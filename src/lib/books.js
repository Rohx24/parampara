import { fetchWithSession, supabase } from "./supabase";

const BUCKET = "books";
const LINK_SECONDS = 60 * 60 * 6;
const PAGES_AT_ONCE = 3;

const pagePath = (book, page) => `${book.family_id}/${book.id}/${page}.jpg`;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function check({ data, error }) {
  if (error) throw new Error("Couldn't reach your books. Please try again.");
  return data;
}

async function callBuddy(route, body) {
  const res = await fetchWithSession(`/api/books/${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const reply = await res.json().catch(() => ({}));
  if (res.ok) return reply;
  const error = new Error(reply.error || "Buddy could not do that right now. Please try again.");
  error.retry = res.status === 429 || res.status >= 500;
  throw error;
}

/** Up to three tries, waiting longer each time. Errors that won't change are not retried. */
async function withRetries(action) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      if (attempt === 3 || error.retry === false) throw error;
      await wait(attempt * 5000);
    }
  }
}

const toDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Temporary private links to page pictures, as { [page]: url }. */
async function pageLinks(book, pages) {
  const { data } = await supabase.storage
    .from(BUCKET)
    .createSignedUrls(pages.map((page) => pagePath(book, page)), LINK_SECONDS);
  return Object.fromEntries((data ?? []).map((row, i) => [pages[i], row.signedUrl]));
}

export async function listBooks() {
  const books = check(await supabase.from("books").select("*").order("created_at", { ascending: false }));
  return Promise.all(books.map(async (book) => ({ ...book, cover: (await pageLinks(book, [1]))[1] })));
}

/** One book with links to all its pages, or null if it isn't this family's. */
export async function getBook(id) {
  const book = check(await supabase.from("books").select("*").eq("id", id).maybeSingle());
  if (!book) return null;
  const pages = Array.from({ length: book.page_count }, (_, i) => i + 1);
  return { ...book, pages: await pageLinks(book, pages) };
}

export async function deleteBook(book) {
  const paths = Array.from({ length: book.page_count }, (_, i) => pagePath(book, i + 1));
  check(await supabase.storage.from(BUCKET).remove(paths));
  check(await supabase.from("books").delete().eq("id", book.id));
}

const CREATE_ERRORS = {
  full: "Your shelf is full (10 books). Remove one to add another.",
  signed_out: "Please sign in again.",
};

/**
 * Saves a book and has Buddy read every page. `pages` comes from openPages().
 * If anything fails for good, the half-read book is removed.
 */
export async function addBook({ title, familyId, pages, onProgress }) {
  const created = check(await supabase.rpc("create_book", { p_title: title, p_page_count: pages.count }));
  if (created.status !== "ok") throw new Error(CREATE_ERRORS[created.status] || "Please check the book's name.");
  const book = { id: created.id, family_id: familyId, page_count: pages.count };

  let next = 1;
  let done = 0;
  let failed = false;
  const readPages = async () => {
    while (next <= pages.count && !failed) {
      const page = next;
      next += 1;
      const picture = await pages.getPage(page);
      await withRetries(async () => {
        const { error } = await supabase.storage
          .from(BUCKET)
          .upload(pagePath(book, page), picture, { contentType: "image/jpeg" });
        // A retry after a lost reply finds its own earlier upload, which is fine.
        if (error && !/exists|duplicate/i.test(error.message)) throw new Error("Couldn't upload a page. Please try again.");
      });
      const image = await toDataUrl(picture);
      await withRetries(() => callBuddy("page", { bookId: book.id, page, image }));
      done += 1;
      onProgress?.(done, pages.count);
    }
  };

  const workers = Array.from({ length: PAGES_AT_ONCE }, () =>
    readPages().catch((error) => {
      failed = true;
      throw error;
    })
  );
  try {
    await Promise.all(workers);
    await withRetries(() => callBuddy("finish", { bookId: book.id }));
  } catch (error) {
    // Let the other pages stop first, so none is saved after the clean-up.
    await Promise.allSettled(workers);
    await deleteBook(book).catch(() => undefined);
    throw error;
  }
  return book;
}

/** Returns { found, answer, pages }. */
export function askBook({ bookId, question, language, age, history }) {
  return callBuddy("ask", { bookId, question, language, age, history });
}
