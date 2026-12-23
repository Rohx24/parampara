import { guard, json, readJson } from "./guard.js";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Shared checks for the book routes. `handle` gets a parsed body with a valid bookId. */
export function bookRoute(name, { perMinute, maxChars }, handle) {
  return async function POST(request) {
    const refused = guard(request, name, perMinute);
    if (refused) return refused;
    if (!process.env.OPENAI_API_KEY) return json(503, { error: "AI is not configured" });
    if (!request.headers.get("x-session-token")) return json(401, { error: "Please sign in again." });
    const body = await readJson(request, maxChars);
    if (!body || !UUID.test(body.bookId ?? "")) return json(400, { error: "Invalid request" });
    try {
      return await handle(request, body);
    } catch (error) {
      console.error(`${name} failed`, error.message);
      return json(502, { error: "Buddy could not do that right now. Please try again." });
    }
  };
}
