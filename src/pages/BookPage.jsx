import React, { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { authErrorClass } from "../components/AuthShell.jsx";
import BookShell from "../components/BookShell.jsx";
import { useSession } from "../context/SessionContext.jsx";
import { askBook, getBook } from "../lib/books";
import { logEvent } from "../lib/db";
import { speak, stopSpeaking } from "../lib/speech";
import { getSpeechRecognition, VOICE_LANGUAGES } from "../lib/voice";

const NOT_IN_BOOK = {
  english: "I couldn't find that in this book. Try asking something else about the story!",
  hindi: "मुझे यह इस किताब में नहीं मिला। कहानी के बारे में कुछ और पूछो!",
  tamil: "இது இந்தப் புத்தகத்தில் இல்லை. கதையைப் பற்றி வேறு ஏதாவது கேள்!",
  telugu: "ఇది ఈ పుస్తకంలో కనిపించలేదు. కథ గురించి ఇంకేదైనా అడుగు!",
  kannada: "ಇದು ಈ ಪುಸ್ತಕದಲ್ಲಿ ಸಿಗಲಿಲ್ಲ. ಕಥೆಯ ಬಗ್ಗೆ ಬೇರೆ ಏನಾದರೂ ಕೇಳು!",
  malayalam: "ഇത് ഈ പുസ്തകത്തിൽ കണ്ടില്ല. കഥയെക്കുറിച്ച് വേറെ എന്തെങ്കിലും ചോദിക്കൂ!",
};

const roundButton =
  "min-h-12 rounded-full px-5 text-base font-semibold shadow-soft transition disabled:cursor-not-allowed disabled:opacity-50";

export default function BookPage() {
  const { id } = useParams();
  const { childProfile } = useSession();
  const [book, setBook] = useState(undefined);
  const [loadError, setLoadError] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    let alive = true;
    setBook(undefined);
    setLoadError("");
    getBook(id)
      .then((found) => alive && setBook(found))
      .catch((err) => alive && setLoadError(err.message));
    return () => {
      alive = false;
      stopSpeaking();
    };
  }, [id]);

  if (!book) {
    let message = "Opening the book...";
    if (loadError) message = loadError;
    else if (book === null) message = "This book isn't on your shelf.";
    return <BookShell backTo="/library" backLabel="Family Books" title="Family Books" subtitle={message} />;
  }

  return (
    <BookShell backTo="/library" backLabel="Family Books" title={book.title}>
      <div className="grid items-start gap-8 lg:grid-cols-2">
        <PageViewer book={book} page={page} onPage={setPage} />
        <Chat key={book.id} book={book} child={childProfile} onPage={setPage} />
      </div>
    </BookShell>
  );
}

function PageViewer({ book, page, onPage }) {
  return (
    <section id="book-page" aria-label="Book pages" className="scroll-mt-4 lg:sticky lg:top-6">
      <div className="flex h-[60vh] items-center justify-center overflow-hidden rounded-2xl bg-white/85 p-2 shadow-card lg:h-[72vh]">
        {book.pages[page] ? (
          <img src={book.pages[page]} alt={`Page ${page} of ${book.title}`} className="max-h-full max-w-full rounded-lg object-contain" />
        ) : (
          <p className="text-base text-slate-600">This page couldn&apos;t be loaded.</p>
        )}
      </div>
      <div className="mt-4 flex items-center justify-between gap-3">
        <button type="button" disabled={page === 1} onClick={() => onPage(page - 1)} className={`${roundButton} bg-white text-slate-700`}>
          Back
        </button>
        <p aria-live="polite" className="text-base font-semibold text-slate-700">Page {page} of {book.page_count}</p>
        <button type="button" disabled={page === book.page_count} onClick={() => onPage(page + 1)} className={`${roundButton} bg-white text-slate-700`}>
          Next
        </button>
      </div>
    </section>
  );
}

function Chat({ book, child, onPage }) {
  const preferred = child?.preferred_language?.toLowerCase();
  const [languageId, setLanguageId] = useState(VOICE_LANGUAGES.some((l) => l.id === preferred) ? preferred : "english");
  const language = VOICE_LANGUAGES.find((l) => l.id === languageId);
  const [turns, setTurns] = useState([]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const [voice, setVoice] = useState(null); // the answer being read aloud: { turn, playing }
  const [naturalVoice, setNaturalVoice] = useState(false);
  const recognition = useRef(null);
  const latest = useRef(null);

  useEffect(() => () => recognition.current?.abort(), []);
  useEffect(() => {
    latest.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [turns.length, busy]);

  // On a phone the page sits above the chat, so bring it into view
  const showPage = (page) => {
    onPage(page);
    document.getElementById("book-page")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  const ask = async (text) => {
    const asked = text.trim();
    if (!asked || busy) return;
    setBusy(true);
    setError("");
    setQuestion("");
    try {
      const reply = await askBook({
        bookId: book.id,
        question: asked,
        language: language.label,
        age: child?.age,
        history: turns.filter((t) => t.found).slice(-3).map((t) => ({ question: t.question, answer: t.answer })),
      });
      const answer = reply.found ? reply.answer : NOT_IN_BOOK[languageId];
      setTurns((current) => [...current, { ...reply, question: asked, answer, languageId }]);
      if (reply.pages.length) onPage(reply.pages[0]);
      logEvent(child?.id, "book_question", { bookId: book.id, found: reply.found, language: languageId });
    } catch (err) {
      setError(err.message);
      setQuestion(asked);
    } finally {
      setBusy(false);
    }
  };

  const hear = async (index) => {
    if (voice?.turn === index) {
      stopSpeaking();
      return;
    }
    const turn = turns[index];
    setError("");
    const started = speak(turn.answer, turn.languageId, { onEnd: () => setVoice(null) });
    setVoice({ turn: index, playing: false });
    const kind = await started;
    if (kind === "natural") {
      setNaturalVoice(true);
      setVoice((now) => (now?.turn === index ? { turn: index, playing: true } : now));
    } else if (kind === "none") {
      const { label } = VOICE_LANGUAGES.find((l) => l.id === turn.languageId);
      setError(`There's no ${label} voice available right now.`);
    }
  };

  const toggleListening = () => {
    if (listening) {
      recognition.current?.stop();
      return;
    }
    const Recognition = getSpeechRecognition();
    const rec = new Recognition();
    rec.lang = language.speechCode;
    rec.onresult = (event) => setQuestion(event.results[0][0].transcript);
    rec.onerror = () => setError("I couldn't hear that. Try again, or type your question.");
    rec.onend = () => setListening(false);
    recognition.current = rec;
    stopSpeaking();
    setError("");
    setListening(true);
    rec.start();
  };

  return (
    <section aria-label="Ask Buddy" className="rounded-3xl border border-white/60 bg-white/85 p-5 shadow-card sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl font-semibold text-buddy-cocoa">Ask Buddy</h2>
        <label className="flex items-center gap-2 text-base font-semibold text-slate-700">
          <span>Answer in</span>
          <select
            value={languageId}
            onChange={(e) => setLanguageId(e.target.value)}
            className="min-h-12 rounded-full border-2 border-slate-200 bg-white px-3 text-base font-semibold text-slate-700"
          >
            {VOICE_LANGUAGES.map((l) => (
              <option key={l.id} value={l.id}>{l.label}</option>
            ))}
          </select>
        </label>
      </div>

      <div aria-live="polite" className="mt-5 max-h-[50vh] space-y-5 overflow-y-auto">
        {!turns.length && !busy ? (
          <p className="text-base text-slate-600">
            Ask anything about this book. Buddy only answers from its pages, and shows you which one.
          </p>
        ) : null}
        {turns.map((turn, i) => (
          <div key={i} ref={i === turns.length - 1 ? latest : null} className="space-y-2">
            <p className="ml-auto w-fit max-w-[85%] break-words rounded-2xl bg-buddy-grape px-4 py-3 text-base text-white">{turn.question}</p>
            <div className="w-fit max-w-[92%] rounded-2xl bg-buddy-mint/60 px-4 py-3">
              <p className="break-words text-lg text-slate-800">{turn.answer}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {turn.pages.map((n) => (
                  <button key={n} type="button" onClick={() => showPage(n)} className="min-h-11 rounded-full bg-white px-4 text-base font-semibold text-buddy-grape shadow-soft">
                    See page {n}
                  </button>
                ))}
                <button type="button" onClick={() => hear(i)} className="min-h-11 rounded-full bg-white px-4 text-base font-semibold text-slate-700 shadow-soft">
                  {voice?.turn !== i ? "Hear it" : voice.playing ? "Stop" : "Getting ready..."}
                </button>
              </div>
            </div>
          </div>
        ))}
        {busy ? <p ref={latest} className="text-base font-semibold text-slate-600">Buddy is looking through the book...</p> : null}
      </div>

      {error ? <p role="alert" className={`mt-4 ${authErrorClass}`}>{error}</p> : null}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
        className="mt-5 space-y-3"
      >
        <input
          type="text"
          aria-label="Your question"
          value={question}
          maxLength={300}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={listening ? "Listening..." : "Type your question"}
          className="min-h-14 w-full rounded-2xl border-2 border-slate-200 bg-white px-4 text-lg text-slate-800 outline-none focus:border-buddy-grape focus:ring-4 focus:ring-buddy-grape/20"
        />
        <div className="flex gap-3">
          {getSpeechRecognition() ? (
            <button type="button" onClick={toggleListening} disabled={busy} className={`${roundButton} flex-1 bg-buddy-peach text-buddy-cocoa`}>
              {listening ? "Stop" : "Speak"}
            </button>
          ) : null}
          <button type="submit" disabled={busy || !question.trim()} className={`${roundButton} flex-1 bg-buddy-grape text-white`}>
            Ask
          </button>
        </div>
      </form>
      {naturalVoice ? (
        <p className="mt-4 text-sm text-slate-600">
          Buddy&apos;s voice is made with AI by{" "}
          <a href="https://elevenlabs.io" target="_blank" rel="noreferrer" className="underline underline-offset-4">elevenlabs.io</a>
        </p>
      ) : null}
    </section>
  );
}
