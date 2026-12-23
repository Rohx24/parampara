import React, { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { authErrorClass, authInputClass, authLabelClass, authPrimaryClass } from "../components/AuthShell.jsx";
import BookShell from "../components/BookShell.jsx";
import { useSession } from "../context/SessionContext.jsx";
import { addBook, deleteBook, listBooks } from "../lib/books";
import { MAX_PAGES, openPages } from "../lib/pageImages";
import { hasSupabase } from "../lib/supabase";

const STEPS = [
  { title: "Add a book", text: "Upload a comic or storybook you loved, as a PDF or photos of its pages." },
  { title: "Buddy reads it", text: "Buddy goes through every page, the words and the pictures." },
  { title: "Your child asks", text: "They type or speak a question. Buddy answers in their language and shows the page." },
];

export default function Library() {
  const [books, setBooks] = useState(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    setError("");
    listBooks().then(setBooks).catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    if (hasSupabase) load();
  }, [load]);

  const handleDelete = async (book) => {
    if (!window.confirm(`Remove "${book.title}"? This can't be undone.`)) return;
    try {
      await deleteBook(book);
      setBooks((current) => current.filter((b) => b.id !== book.id));
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <BookShell
      backTo="/home"
      backLabel="Home"
      title="Family Books"
      subtitle="Share the comics you grew up with. Your child can ask Buddy anything about the story, in the language they're learning."
      centered
    >
      {!hasSupabase ? (
        <p className={authErrorClass}>Family Books needs the online database, which isn&apos;t set up here.</p>
      ) : (
        <>
          {adding || books?.length === 0 ? <HowItWorks /> : null}
          {adding ? (
            <AddBook onCancel={() => setAdding(false)} />
          ) : (
            <div className="flex justify-center">
              <button type="button" onClick={() => setAdding(true)} className={`${authPrimaryClass} sm:w-auto sm:px-8`}>
                Add a book
              </button>
            </div>
          )}
          {error ? (
            <div className="mt-6 text-center">
              <p className={authErrorClass}>{error}</p>
              <button type="button" onClick={load} className="mt-2 min-h-12 text-base font-semibold text-buddy-grape underline-offset-4 hover:underline">
                Try again
              </button>
            </div>
          ) : null}
          {!adding ? <Shelf books={books} failed={Boolean(error)} onDelete={handleDelete} /> : null}
        </>
      )}
    </BookShell>
  );
}

function HowItWorks() {
  return (
    <section aria-label="How it works" className="mb-8">
      <ol className="grid gap-4 sm:grid-cols-3">
        {STEPS.map((step, i) => (
          <li key={step.title} className="flex gap-3 rounded-2xl border border-white/60 bg-white/85 p-5 shadow-card sm:flex-col sm:items-center sm:text-center">
            <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-buddy-mint font-display text-lg font-semibold text-buddy-cocoa">
              {i + 1}
            </span>
            <div>
              <h2 className="font-display text-lg font-semibold text-buddy-cocoa">{step.title}</h2>
              <p className="mt-1 text-base text-slate-600">{step.text}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="mx-auto mt-6 max-w-2xl text-center text-base text-slate-600">
        Try &ldquo;Who is this story about?&rdquo; or &ldquo;What happened at the end?&rdquo; If the answer isn&apos;t in the book, Buddy says so.
      </p>
    </section>
  );
}

function Shelf({ books, failed, onDelete }) {
  if (!books) return failed ? null : <p className="mt-8 text-center text-base text-slate-600">Opening your bookshelf...</p>;
  if (!books.length) {
    return <p className="mt-8 text-center text-base text-slate-600">No books on your shelf yet.</p>;
  }
  return (
    <ul className="mt-8 flex flex-wrap justify-center gap-4 sm:gap-6">
      {books.map((book) => {
        const ready = book.status === "ready";
        const card = (
          <>
            <span className="block aspect-[3/4] overflow-hidden rounded-xl bg-buddy-sky/50">
              {book.cover ? <img src={book.cover} alt="" className="h-full w-full object-cover" /> : null}
            </span>
            <span className="mt-3 block break-words font-display text-lg font-semibold text-buddy-cocoa">{book.title}</span>
            <span className="mt-1 block text-sm text-slate-600">
              {ready ? `${book.page_count} ${book.page_count === 1 ? "page" : "pages"}` : "Not finished reading"}
            </span>
          </>
        );
        return (
          <li key={book.id} className="flex w-[calc(50%-0.5rem)] flex-col rounded-2xl sm:w-56 border border-white/60 bg-white/85 p-3 shadow-card">
            {ready ? (
              <Link to={`/library/${book.id}`} className="block flex-1 rounded-xl">{card}</Link>
            ) : (
              <div className="flex-1 opacity-70">{card}</div>
            )}
            <button
              type="button"
              onClick={() => onDelete(book)}
              aria-label={`Remove ${book.title}`}
              className="mt-2 min-h-11 self-start text-sm font-semibold text-slate-600 underline-offset-4 hover:text-red-600 hover:underline"
            >
              Remove
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function AddBook({ onCancel }) {
  const navigate = useNavigate();
  const { session } = useSession();
  const [title, setTitle] = useState("");
  const [files, setFiles] = useState([]);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState("");
  const ready = Boolean(title.trim()) && files.length > 0;

  // Closing the tab part-way would leave a half-read book
  useEffect(() => {
    if (!progress) return undefined;
    const warn = (event) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [progress]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!ready || progress) return;
    setError("");
    setProgress({ done: 0, total: 0 });
    try {
      const pages = await openPages(files);
      setProgress({ done: 0, total: pages.count });
      const book = await addBook({
        title: title.trim(),
        familyId: session.familyId,
        pages,
        onProgress: (done, total) => setProgress({ done, total }),
      });
      navigate(`/library/${book.id}`);
    } catch (err) {
      setError(err.message);
      setProgress(null);
    }
  };

  if (progress) {
    const { done, total } = progress;
    let label = "Opening your book...";
    if (total) label = done === total ? "Remembering the whole story..." : `Buddy has read ${done} of ${total} pages`;
    return (
      <div className="mx-auto max-w-xl rounded-3xl border border-white/60 bg-white/85 p-5 shadow-card sm:p-8">
        <p role="status" className="font-display text-xl font-semibold text-buddy-cocoa">{label}</p>
        <div className="mt-4 h-3 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
          <div
            className="h-full rounded-full bg-buddy-grape transition-[width] duration-500"
            style={{ width: `${total ? Math.max(4, (done / total) * 100) : 4}%` }}
          />
        </div>
        <p className="mt-4 text-base text-slate-600">Keep this page open until it&apos;s done.</p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="mx-auto max-w-xl space-y-5 rounded-3xl border border-white/60 bg-white/85 p-5 shadow-card sm:p-8">
      <label className={authLabelClass}>
        <span>Name of the book</span>
        <input type="text" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} className={authInputClass} autoFocus />
      </label>
      <label className={authLabelClass}>
        <span>Pages</span>
        <input
          type="file"
          multiple
          accept="application/pdf,image/jpeg,image/png,image/webp"
          onChange={(e) => setFiles([...e.target.files])}
          className="block w-full rounded-2xl border-2 border-dashed border-slate-300 bg-white p-4 text-base text-slate-700 file:mr-4 file:min-h-12 file:rounded-full file:border-0 file:bg-buddy-mint file:px-5 file:text-base file:font-semibold file:text-buddy-cocoa"
        />
        <span className="block text-sm font-normal text-slate-600">
          One PDF, or a photo of each page in order. Up to {MAX_PAGES} pages.
        </span>
      </label>
      {files.length > 1 ? (
        <ol className="list-inside list-decimal space-y-1 text-sm text-slate-600">
          {files.map((file, i) => (
            <li key={`${file.name}-${i}`} className="truncate">{file.name}</li>
          ))}
        </ol>
      ) : null}
      <p className="text-sm text-slate-600">
        Only your family can open this book. Its pages are sent to OpenAI so Buddy can read them, and answers you play aloud are voiced by ElevenLabs.
      </p>
      {error ? <p role="alert" className={authErrorClass}>{error}</p> : null}
      <button type="submit" disabled={!ready} className={authPrimaryClass}>Let Buddy read it</button>
      <button type="button" onClick={onCancel} className="min-h-12 w-full text-base font-semibold text-slate-700 underline-offset-4 hover:underline">
        Cancel
      </button>
    </form>
  );
}
