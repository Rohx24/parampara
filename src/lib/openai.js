const BASE_URL = "/api/openai";
const ADMIN_TOKEN_KEY = "bashabuddy_admin_token";

// ── Instant TTS via browser Web Speech API ────────────────────────────────────
// Uses the best available neural voice (Google/Microsoft/Apple) — zero latency.
// Preferred voice priority: Google > Microsoft > Apple > any.

let _voiceCache = null;

function _getBestEnglishVoice() {
  if (!window.speechSynthesis) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  // Priority list — these are the neural voices that sound most human
  const preferred = [
    (v) => /google/i.test(v.name) && v.lang.startsWith("en"),
    (v) => /microsoft.*natural/i.test(v.name) && v.lang.startsWith("en"),
    (v) => /microsoft/i.test(v.name) && v.lang.startsWith("en"),
    (v) => /zira|david|mark|hazel|susan|george/i.test(v.name) && v.lang.startsWith("en"),
    (v) => /samantha|karen|moira|daniel|oliver/i.test(v.name) && v.lang.startsWith("en"),
    (v) => v.lang === "en-US",
    (v) => v.lang.startsWith("en"),
  ];

  for (const match of preferred) {
    const found = voices.find(match);
    if (found) return found;
  }
  return voices[0] ?? null;
}

export function openaiSpeak(text, _voice = "nova") {
  return new Promise((resolve, reject) => {
    if (!text || !window.speechSynthesis) { reject(new Error("no speech")); return; }
    window.speechSynthesis.cancel();

    const speak = () => {
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "en-US";
      utter.rate = 0.92;
      utter.pitch = 1;
      const voice = _voiceCache || _getBestEnglishVoice();
      if (voice) { _voiceCache = voice; utter.voice = voice; }
      utter.onend = resolve;
      utter.onerror = reject;
      window.speechSynthesis.speak(utter);
    };

    // Voices may not be loaded yet on first call — wait for them
    if (window.speechSynthesis.getVoices().length > 0) {
      speak();
    } else {
      window.speechSynthesis.onvoiceschanged = () => { speak(); };
    }
  });
}

export function stopOpenaiSpeak() {
  if (window.speechSynthesis) window.speechSynthesis.cancel();
}

/**
 * Single-shot chat completion. Returns the assistant's reply as a string.
 */
export async function chatCompletion(
  messages,
  { model = "gpt-4o-mini", temperature = 0.7, max_tokens = 400 } = {}
) {
  const res = await fetch(`${BASE_URL}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages, temperature, max_tokens }),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => res.statusText);
    throw new Error(`OpenAI ${res.status}: ${err}`);
  }
  const data = await res.json();
  return data.choices[0].message.content ?? "";
}

/**
 * Fine-tuning runs on the server and needs the admin token, which is kept only
 * for this browser tab.
 */
async function fineTuneRequest(body) {
  let token = sessionStorage.getItem(ADMIN_TOKEN_KEY);
  if (!token) {
    token = window.prompt("Enter the admin token to use fine-tuning") ?? "";
    sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
  }
  const res = await fetch(`${BASE_URL}/fine-tune`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-admin-token": token },
    body: JSON.stringify(body),
  });
  if (res.status === 403) sessionStorage.removeItem(ADMIN_TOKEN_KEY);
  if (!res.ok) {
    const err = await res.text().catch(() => res.statusText);
    throw new Error(`Fine-tune ${res.status}: ${err}`);
  }
  return res.json();
}

/**
 * Upload a JSONL string as a training file.
 * Returns the file object { id, filename, ... }.
 */
export function uploadTrainingFile(jsonlContent, filename = "training.jsonl") {
  return fineTuneRequest({ action: "upload", jsonl: jsonlContent, filename });
}

/**
 * Create a fine-tuning job from an already-uploaded training file.
 * Returns the fine-tune job object { id, status, model, ... }.
 */
export function createFineTuneJob(trainingFileId, suffix = "bashabuddy") {
  return fineTuneRequest({ action: "create", trainingFileId, suffix });
}

/**
 * Get the status of an existing fine-tuning job.
 * Status values: validating_files | queued | running | succeeded | failed | cancelled
 */
export function getFineTuneJob(jobId) {
  return fineTuneRequest({ action: "status", jobId });
}
