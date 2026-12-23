import React from "react";
import { Link } from "react-router-dom";

/** Page frame shared by the book pages. `centered` is for pages with a single column. */
export default function BookShell({ backTo, backLabel, title, subtitle, centered = false, children }) {
  return (
    <main
      className={`mx-auto w-full px-4 pb-[max(3rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))] sm:px-10 ${
        centered ? "max-w-4xl" : "max-w-6xl"
      }`}
    >
      <Link
        to={backTo}
        className="inline-flex min-h-12 items-center gap-2 rounded-full bg-white/80 px-4 text-base font-semibold text-slate-700 shadow-soft transition hover:-translate-y-0.5"
      >
        <span aria-hidden="true">←</span> {backLabel}
      </Link>
      <div className={`mt-6 ${centered ? "text-center" : ""}`}>
        <h1 className="break-words font-display text-3xl font-semibold text-buddy-cocoa sm:text-4xl">{title}</h1>
        {subtitle ? <p className={`mt-2 max-w-2xl text-base text-slate-600 ${centered ? "mx-auto" : ""}`}>{subtitle}</p> : null}
      </div>
      <div className="mt-8">{children}</div>
    </main>
  );
}
