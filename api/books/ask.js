import { answerFromScenes, embed, rewriteQuestion } from "../_lib/bookRag.js";
import { bookRoute } from "../_lib/bookRoute.js";
import { rpc, select } from "../_lib/db.js";
import { json } from "../_lib/guard.js";

const LANGUAGES = new Set(["Hindi", "Tamil", "Telugu", "Kannada", "Malayalam", "English"]);
const MAX_QUESTION = 300;

// Body: { bookId, question, language, age, history: [{ question, answer }] }.
// Replies { found, answer, pages }. found is false when the book does not say.
export const POST = bookRoute("book-ask", { perMinute: 20, maxChars: 8_000 }, async (request, body) => {
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question || question.length > MAX_QUESTION || !LANGUAGES.has(body.language)) {
    return json(400, { error: "Invalid request" });
  }
  // Checked before any paid call, so an old or made-up token costs nothing.
  if (!(await rpc(request, "current_family_id", {}))) return json(401, { error: "Please sign in again." });

  const history = (Array.isArray(body.history) ? body.history : []).slice(-3).map((turn) => ({
    question: String(turn?.question ?? "").slice(0, MAX_QUESTION),
    answer: String(turn?.answer ?? "").slice(0, 600),
  }));
  const age = Number.isInteger(body.age) && body.age >= 3 && body.age <= 18 ? body.age : 8;

  const query = await rewriteQuestion(question, history);
  const [vector] = await embed([query]);
  const [found, wholeBook] = await Promise.all([
    rpc(request, "search_book", {
      p_book_id: body.bookId,
      p_embedding: JSON.stringify(vector),
      p_query: query,
      p_limit: 6,
    }),
    select(request, "book_scenes", { book_id: `eq.${body.bookId}`, page_number: "eq.0", select: "page_number,said,summary" }),
  ]);
  // The whole-book scene always goes last, because it says who everyone is.
  const scenes = [...found.filter((s) => s.page_number > 0), ...wholeBook];
  const result = await answerFromScenes({ question, query, scenes, language: body.language, age });
  return json(200, result ? { found: true, ...result } : { found: false, answer: "", pages: [] });
});
