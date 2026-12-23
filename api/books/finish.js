import { summariseBook } from "../_lib/bookRag.js";
import { bookRoute } from "../_lib/bookRoute.js";
import { rpc, select } from "../_lib/db.js";
import { json } from "../_lib/guard.js";

// Called once every page is read: adds the whole-book summary and marks it ready.
export const POST = bookRoute("book-finish", { perMinute: 10, maxChars: 1_000 }, async (request, { bookId }) => {
  const claim = await rpc(request, "claim_page_read", { p_book_id: bookId, p_page: 0 });
  if (claim === "limit") return json(403, { error: "That's a lot of pages for one day. Please try again tomorrow." });
  if (claim !== "ok") return json(404, { error: "Book not found" });

  const [book] = await select(request, "books", { id: `eq.${bookId}`, select: "title" });
  const scenes = await select(request, "book_scenes", {
    book_id: `eq.${bookId}`,
    page_number: "gte.1",
    select: "page_number,said,summary",
    order: "page_number,position",
  });
  if (!scenes.length) return json(422, { error: "Buddy couldn't find a story on these pages. Try clearer pictures." });

  const summary = await summariseBook(book.title, scenes);
  await rpc(request, "save_book_page", { p_book_id: bookId, p_page: 0, p_scenes: summary });
  return json(200, { ok: true });
});
