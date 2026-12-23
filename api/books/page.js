import { readPage } from "../_lib/bookRag.js";
import { bookRoute } from "../_lib/bookRoute.js";
import { rpc } from "../_lib/db.js";
import { json } from "../_lib/guard.js";

const JPEG = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

// Reads one page and saves its scenes. Body: { bookId, page, image }.
export const POST = bookRoute("book-page", { perMinute: 60, maxChars: 1_500_000 }, async (request, body) => {
  const { bookId, page, image } = body;
  if (!Number.isInteger(page) || page < 1 || typeof image !== "string" || !JPEG.test(image)) {
    return json(400, { error: "Invalid request" });
  }
  const claim = await rpc(request, "claim_page_read", { p_book_id: bookId, p_page: page });
  if (claim === "limit") return json(403, { error: "That's a lot of pages for one day. Please try again tomorrow." });
  if (claim !== "ok") return json(404, { error: "Book not found" });

  const scenes = await readPage(image);
  await rpc(request, "save_book_page", { p_book_id: bookId, p_page: page, p_scenes: scenes });
  return json(200, { scenes: scenes.length });
});
