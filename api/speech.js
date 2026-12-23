import { rpc } from "./_lib/db.js";
import { guard, json, readJson } from "./_lib/guard.js";

// Each language's code and a storytelling voice made for it. Sarvam has no
// Malayalam persona, so that one borrows a speaker it recommends for Malayalam.
const VOICES = {
  hindi: { code: "hi-IN", speaker: "ritu_hi_kids" },
  tamil: { code: "ta-IN", speaker: "gokul_ta_narration" },
  telugu: { code: "te-IN", speaker: "kavitha_te_narration" },
  kannada: { code: "kn-IN", speaker: "suchitra_kn_narration" },
  malayalam: { code: "ml-IN", speaker: "pooja_te_conversation" },
  english: { code: "en-IN", speaker: "nupur_en_kids" },
};
const MAX_TEXT = 1200;

// Reads text aloud with Sarvam. Body: { text, language }. Replies with an MP3.
// Any failure is a 503, and the browser then uses the device's own voice.
export async function POST(request) {
  const refused = guard(request, "speech", 60);
  if (refused) return refused;
  const key = process.env.SARVAM_API_KEY;
  if (!key) return json(503, { error: "Voice is not configured" });

  const body = await readJson(request, 6_000);
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text || text.length > MAX_TEXT || !Object.hasOwn(VOICES, body.language)) {
    return json(400, { error: "Invalid request" });
  }
  try {
    if (!(await rpc(request, "current_family_id", {}))) return json(401, { error: "Please sign in again." });
    const { code, speaker } = VOICES[body.language];
    const res = await fetch("https://api.sarvam.ai/text-to-speech", {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-subscription-key": key },
      body: JSON.stringify({
        model: "bulbul:v4-flash",
        text,
        language_code: code,
        speaker,
        pace: 0.9, // a little slower, for children
        speech_sample_rate: 24000,
        output_audio_codec: "mp3",
      }),
      signal: AbortSignal.timeout(45_000),
    });
    const reply = await res.json().catch(() => null);
    if (!res.ok || !reply?.audios?.[0]) {
      console.error("Sarvam failed", res.status, reply?.error?.code ?? "");
      return json(503, { error: "Voice is unavailable" });
    }
    return new Response(Buffer.from(reply.audios[0], "base64"), {
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("speech failed", error.message);
    return json(503, { error: "Voice is unavailable" });
  }
}
