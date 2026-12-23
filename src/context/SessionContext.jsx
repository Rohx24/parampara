import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { resumeSession, signOut } from "../lib/db";
import { forgetSpeech, stopSpeaking } from "../lib/speech";
import { setSessionToken } from "../lib/supabase";

const SESSION_KEY = "paramparaSession";
const PROFILE_KEY = "paramparaChildProfile";
const THIRTY_DAYS_MS = 1000 * 60 * 60 * 24 * 30;

const safeParse = (raw) => {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (error) {
    return null;
  }
};

const readCachedProfile = (familyId, childId) => {
  if (typeof localStorage === "undefined") return null;
  const parsed = safeParse(localStorage.getItem(PROFILE_KEY));
  if (!parsed) return null;
  if (parsed?.id === childId && parsed?.family_id === familyId) {
    return parsed;
  }
  return null;
};

const readAnyCachedProfile = () => {
  if (typeof localStorage === "undefined") return null;
  const parsed = safeParse(localStorage.getItem(PROFILE_KEY));
  return parsed || null;
};

const clearStoredSession = () => {
  setSessionToken(null);
  if (typeof localStorage === "undefined") return;
  localStorage.removeItem(SESSION_KEY);
};

const SessionContext = createContext(null);

export function SessionProvider({ children }) {
  const [session, setSession] = useState(null);
  const [childProfile, setChildProfile] = useState(null);
  const [lastChildProfile, setLastChildProfile] = useState(null);
  const [sessionReady, setSessionReady] = useState(false);

  const cacheLastProfile = useCallback((profile) => {
    if (typeof localStorage === "undefined") return;
    if (!profile) return;
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  }, []);

  const setActiveProfile = useCallback(
    (profile) => {
      setChildProfile(profile);
      if (profile) {
        setLastChildProfile(profile);
        cacheLastProfile(profile);
      }
    },
    [cacheLastProfile]
  );

  const clearActiveProfile = useCallback(() => {
    setChildProfile(null);
  }, []);

  const loadSession = useCallback(async () => {
    try {
      if (typeof localStorage === "undefined") {
        setSessionReady(true);
        return;
      }
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) {
        const cached = readAnyCachedProfile();
        if (cached) {
          setLastChildProfile(cached);
        }
        clearActiveProfile();
        setSessionReady(true);
        return;
      }
      const parsed = safeParse(raw);
      // Sessions from before tokens existed also end here, and ask for the PIN once.
      if (!parsed?.token || !parsed?.familyId || !parsed?.childId || !parsed?.expiresAt) {
        clearStoredSession();
        const cached = readAnyCachedProfile();
        if (cached) {
          setLastChildProfile(cached);
        }
        clearActiveProfile();
        setSessionReady(true);
        return;
      }
      const expiresAt = new Date(parsed.expiresAt).getTime();
      if (Number.isNaN(expiresAt) || expiresAt < Date.now()) {
        clearStoredSession();
        const cached = readAnyCachedProfile();
        if (cached) {
          setLastChildProfile(cached);
        }
        clearActiveProfile();
        setSessionReady(true);
        return;
      }
      setSessionToken(parsed.token);
      setSession(parsed);
      let profile = null;
      try {
        profile = await resumeSession(parsed.childId);
      } catch (error) {
        // Offline: keep going with the saved profile. A session the database
        // refuses returns null instead, and signs out below.
        profile = readCachedProfile(parsed.familyId, parsed.childId);
      }
      if (profile) {
        setActiveProfile(profile);
      } else {
        clearStoredSession();
        setSession(null);
        const cached = readAnyCachedProfile();
        if (cached) {
          setLastChildProfile(cached);
        } else {
          setLastChildProfile(null);
        }
        clearActiveProfile();
        return;
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn("Failed to load session", error);
    } finally {
      setSessionReady(true);
    }
  }, [clearActiveProfile, setActiveProfile]);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  const loginChild = useCallback(({ token, child }) => {
    const expiresAt = new Date(Date.now() + THIRTY_DAYS_MS).toISOString();
    const payload = {
      token,
      familyId: child.family_id,
      childId: child.id,
      expiresAt,
    };
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
    }
    setSessionToken(token);
    setSession(payload);
    setActiveProfile(child);
  }, [setActiveProfile]);

  const logout = useCallback(() => {
    signOut(session?.token).catch(() => undefined);
    stopSpeaking();
    forgetSpeech();
    clearStoredSession();
    setSession(null);
    clearActiveProfile();
  }, [clearActiveProfile, session?.token]);

  // Signs out and forgets the remembered child on this device.
  const switchChild = useCallback(() => {
    logout();
    setLastChildProfile(null);
    if (typeof localStorage !== "undefined") localStorage.removeItem(PROFILE_KEY);
  }, [logout]);

  const value = useMemo(
    () => ({
      session,
      childProfile,
      lastChildProfile,
      setChildProfile: setActiveProfile,
      sessionReady,
      loginChild,
      logout,
      switchChild,
      reloadSession: loadSession,
    }),
    [
      lastChildProfile,
      childProfile,
      loadSession,
      loginChild,
      logout,
      session,
      sessionReady,
      setActiveProfile,
      switchChild,
    ]
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error("useSession must be used within SessionProvider");
  }
  return ctx;
}
