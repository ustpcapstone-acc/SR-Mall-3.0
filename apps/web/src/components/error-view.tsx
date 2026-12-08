"use client";

import { useEffect } from "react";
import Link from "next/link";

const BUTTON = "inline-flex h-11 w-full items-center justify-center rounded-lg px-5 text-sm font-semibold sm:w-auto";

export type ErrorProps = {
  error: unknown;
  /** Next.js 16 passes retry; older builds pass reset. */
  retry?: () => void;
  reset?: () => void;
};

/**
 * What a visitor sees when a page breaks. Plain words, no technical detail,
 * and a way to try again or leave. `portal` keeps the page inside its
 * sidebar and top bar instead of taking the whole screen.
 */
export function ErrorView({ error, retry, reset, portal, homeHref = "/", homeLabel = "Back to home" }: ErrorProps & { portal?: boolean; homeHref?: string; homeLabel?: string }) {
  useEffect(() => {
    console.error("[PAGE_ERROR]", error);
  }, [error]);
  const tryAgain = retry ?? reset;
  return (
    <main className={portal ? "flex items-center justify-center px-4 py-16" : "flex min-h-screen items-center justify-center bg-kumo-recessed px-4 py-16"}>
      <div role="alert" className="w-full max-w-lg rounded-2xl border border-kumo-line bg-kumo-base p-8 text-center sm:p-10">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-kumo-default sm:text-3xl">Something went wrong.</h1>
        <p className="mx-auto mt-3 max-w-md text-base text-kumo-subtle">
          This page could not load. Nothing you did caused it, and your work was not lost. Try again, and if it keeps happening, tell the mall office.
        </p>
        <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
          {tryAgain && (
            <button type="button" onClick={() => tryAgain()} className={`${BUTTON} cursor-pointer bg-primary text-white hover:bg-primary-hover`}>
              Try again
            </button>
          )}
          <Link href={homeHref} className={`${BUTTON} border border-kumo-line text-kumo-default hover:bg-kumo-tint`}>
            {homeLabel}
          </Link>
        </div>
      </div>
    </main>
  );
}
