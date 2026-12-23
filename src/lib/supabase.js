import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
const hasSupabase = Boolean(supabaseUrl && supabaseAnonKey);

if (!hasSupabase) {
  // eslint-disable-next-line no-console
  console.warn("Supabase env vars missing. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.");
}

export { hasSupabase };

// The signed-in child's token. The database uses it to decide which rows this
// browser may reach; without it, no family data is readable.
let sessionToken = null;

export function setSessionToken(token) {
  sessionToken = token || null;
}

/** fetch, plus the signed-in child's token. Only for our own database and api/ routes. */
export function fetchWithSession(input, init = {}) {
  if (!sessionToken) return fetch(input, init);
  const headers = new Headers(init.headers);
  if (!headers.has("x-session-token")) headers.set("x-session-token", sessionToken);
  return fetch(input, { ...init, headers });
}

export const supabase = hasSupabase
  ? createClient(supabaseUrl, supabaseAnonKey, { global: { fetch: fetchWithSession } })
  : null;
