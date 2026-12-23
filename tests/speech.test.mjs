import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { resetRateLimits } from "../api/_lib/guard.js";
import { POST } from "../api/speech.js";

const HOST = "bhashabuddy.test";
const realFetch = globalThis.fetch;
let family;
let voiceReply;
let voiceCalls;

globalThis.fetch = async (url, init) => {
  if (String(url).startsWith("https://db.test/")) return Response.json(family);
  voiceCalls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
  return voiceReply();
};
after(() => {
  globalThis.fetch = realFetch;
});
beforeEach(() => {
  resetRateLimits();
  family = "family-1";
  voiceCalls = [];
  voiceReply = () => new Response(new Uint8Array([1, 2, 3]));
  Object.assign(process.env, {
    VITE_SUPABASE_URL: "https://db.test",
    VITE_SUPABASE_ANON_KEY: "public",
    ELEVENLABS_API_KEY: "test-voice-value",
    ELEVENLABS_VOICE_ID: "voice1",
  });
});

const say = (body, origin = `https://${HOST}`) =>
  POST(
    new Request(`https://${HOST}/api/speech`, {
      method: "POST",
      headers: { host: HOST, origin, "x-session-token": "token" },
      body: JSON.stringify(body),
    })
  );

test("each language is asked for by name and comes back as audio", async () => {
  const codes = { hindi: "hi", tamil: "ta", telugu: "te", kannada: "kn", malayalam: "ml", english: "en" };
  for (const [language, code] of Object.entries(codes)) {
    const res = await say({ text: "வணக்கம்", language });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "audio/mpeg");
    assert.equal((await res.arrayBuffer()).byteLength, 3);
    assert.equal(voiceCalls.at(-1).body.language_code, code);
  }
  assert.deepEqual(voiceCalls[0].body.inputs, [{ text: "வணக்கம்", voice_id: "voice1" }]);
});

test("nothing is spent without a session, from another site, or on bad input", async () => {
  assert.equal((await say({ text: "hi", language: "english" }, "https://evil.example")).status, 403);
  for (const body of [{ text: " ", language: "tamil" }, { text: "x".repeat(1201), language: "tamil" }, { text: "hi", language: "toString" }, { text: "hi" }]) {
    assert.equal((await say(body)).status, 400);
  }
  family = null;
  assert.equal((await say({ text: "hi", language: "english" })).status, 401);
  assert.equal(voiceCalls.length, 0);
});

test("a missing key, a used-up allowance or an outage all tell the app to use the device voice", async () => {
  voiceReply = () => Response.json({ detail: { status: "quota_exceeded" } }, { status: 401 });
  assert.equal((await say({ text: "hi", language: "english" })).status, 503);
  voiceReply = () => { throw new Error("down"); };
  assert.equal((await say({ text: "hi", language: "english" })).status, 503);
  delete process.env.ELEVENLABS_VOICE_ID;
  assert.equal((await say({ text: "hi", language: "english" })).status, 503);
});
