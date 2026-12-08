"use client";

import type { ErrorProps } from "@/components/error-view";

/** Last resort: the whole app failed, so no styles or providers are available. */
export default function GlobalError({ retry, reset }: ErrorProps) {
  const tryAgain = retry ?? reset;
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#f4f4f5", color: "#18181b" }}>
        <main role="alert" style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div style={{ maxWidth: 480, background: "#fff", border: "1px solid #e4e4e7", borderRadius: 16, padding: 32, textAlign: "center" }}>
            <h1 style={{ fontSize: 24, margin: 0 }}>Something went wrong.</h1>
            <p style={{ color: "#52525b", marginTop: 12 }}>SR Mall could not load. Try again, and if it keeps happening, tell the mall office.</p>
            <div style={{ marginTop: 24, display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap" }}>
              {tryAgain && (
                <button type="button" onClick={() => tryAgain()} style={{ height: 44, padding: "0 20px", borderRadius: 8, border: 0, background: "#c1121f", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
                  Try again
                </button>
              )}
              {/* A plain link on purpose: the router may be what failed. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/" style={{ height: 44, padding: "0 20px", borderRadius: 8, border: "1px solid #e4e4e7", color: "#18181b", fontWeight: 600, display: "inline-flex", alignItems: "center", textDecoration: "none" }}>
                Back to home
              </a>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
