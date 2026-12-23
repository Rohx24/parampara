import { rpc } from "./_lib/db.js";
import { guard, json, readJson } from "./_lib/guard.js";

// ISO codes, so the voice never guesses the language from the script.
const LANGUAGES = { hindi: "hi", tamil: "ta", telugu: "te", kannada: "kn", malayalam: "ml", english: "en" };
const MAX_TEXT = 1200;

// Reads text aloud with ElevenLabs. Body: { text, language }. Replies with an MP3.
// Any failure is a 503, and the browser then uses the device's own voice.
export async function POST(request) {
  const refused = guard(request, "speech", 30);
  if (refused) return refused;
  const { ELEVENLABS_API_KEY: key, ELEVENLABS_VOICE_ID: voice } = process.env;
  if (!key || !voice) return json(503, { error: "Voice is not configured" });

  const body = await readJson(request, 6_000);
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text || text.length > MAX_TEXT || !Object.hasOwn(LANGUAGES, body.language)) {
    return json(400, { error: "Invalid request" });
  }
  try {
    if (!(await rpc(request, "current_family_id", {}))) return json(401, { error: "Please sign in again." });
    const res = await fetch("https://api.elevenlabs.io/v1/text-to-dialogue?output_format=mp3_44100_64", {
      method: "POST",
      headers: { "Content-Type": "application/json", "xi-api-key": key },
      body: JSON.stringify({
        model_id: process.env.ELEVENLABS_MODEL || "eleven_v4",
        language_code: LANGUAGES[body.language],
        inputs: [{ text, voice_id: voice }],
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      const detail = (await res.json().catch(() => null))?.detail;
      console.error("ElevenLabs failed", res.status, detail?.code ?? detail?.status ?? "");
      return json(503, { error: "Voice is unavailable" });
    }
    return new Response(await res.arrayBuffer(), {
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("speech failed", error.message);
    return json(503, { error: "Voice is unavailable" });
  }
}
