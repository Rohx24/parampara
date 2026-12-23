import { fetchWithSession } from "./supabase";
import { checkVoiceFor, speakText, VOICE_LANGUAGES } from "./voice";

// Natural speech from /api/speech, or the device's own voice when that is
// unavailable. Audio is kept on the device, so hearing something again is
// instant and does not use up the monthly allowance.

const CACHE = "buddy-voice-v1";
const PAUSE_AFTER_FAILURE_MS = 5 * 60_000;
// A moment of silence. Playing it during the tap lets phones play the real audio later.
const SILENCE = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

let player = null;
let current = 0; // goes up with every request, so an older one knows to stay quiet
let onCurrentEnd = null;
let retryAt = 0;

async function cacheKey(text, language) {
  const bytes = new TextEncoder().encode(`${language}:${text}`);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return `/voice/${[...hash].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

async function getAudio(text, language) {
  const cache = await globalThis.caches?.open(CACHE).catch(() => null);
  const key = cache && (await cacheKey(text, language));
  const saved = cache && (await cache.match(key));
  if (saved) return saved.blob();
  if (Date.now() < retryAt) return null;
  const res = await fetchWithSession("/api/speech", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, language }),
  });
  if (!res.ok) {
    if (res.status === 503) retryAt = Date.now() + PAUSE_AFTER_FAILURE_MS;
    return null;
  }
  const blob = await res.blob();
  await cache?.put(key, new Response(blob)).catch(() => undefined);
  return blob;
}

export function stopSpeaking() {
  current += 1;
  player?.pause();
  window.speechSynthesis?.cancel();
  onCurrentEnd?.();
  onCurrentEnd = null;
}

/**
 * Reads text aloud. `language` is an id from VOICE_LANGUAGES. Resolves once
 * speech starts, to "natural", "device", "none" (no voice for this language) or
 * "stopped" (something else started first). onEnd runs when it finishes or is stopped.
 */
export async function speak(text, language, { style = "gentle", onEnd } = {}) {
  stopSpeaking();
  const mine = current;
  onCurrentEnd = onEnd ?? null;
  player ??= new Audio();
  player.onended = null;
  player.src = SILENCE;
  player.play().catch(() => undefined);

  const finish = () => {
    if (mine !== current) return;
    onCurrentEnd?.();
    onCurrentEnd = null;
  };
  const blob = await getAudio(text, language).catch(() => null);
  if (mine !== current) return "stopped";
  if (blob) {
    const url = URL.createObjectURL(blob);
    player.src = url;
    player.onended = () => {
      URL.revokeObjectURL(url);
      finish();
    };
    try {
      await player.play();
      return "natural";
    } catch {
      URL.revokeObjectURL(url);
      if (mine !== current) return "stopped";
    }
  }
  const { speechCode } = VOICE_LANGUAGES.find((l) => l.id === language);
  const hasDeviceVoice = await checkVoiceFor(speechCode);
  if (mine !== current) return "stopped";
  if (hasDeviceVoice) speakText(text, speechCode, style);
  finish();
  return hasDeviceVoice ? "device" : "none";
}

/** Removes saved audio, which can include a family's own stories. */
export function forgetSpeech() {
  return globalThis.caches?.delete(CACHE).catch(() => undefined);
}
