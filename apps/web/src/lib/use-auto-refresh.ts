"use client";

import { useEffect, useRef } from "react";

export const REFRESH_EVERY_MS = 60_000;

/**
 * Calls `refresh` every minute while the tab is on screen, and as soon as the
 * person comes back to it. `refresh` must be quiet: no spinner, and what is
 * already shown stays if it fails.
 */
export function useAutoRefresh(refresh: () => unknown, enabled = true) {
  const latest = useRef(refresh);
  useEffect(() => {
    latest.current = refresh;
  });

  useEffect(() => {
    if (!enabled) return;
    const run = async () => {
      if (document.hidden) return;
      try {
        await latest.current();
      } catch {
        // The next round tries again.
      }
    };
    const timer = setInterval(run, REFRESH_EVERY_MS);
    document.addEventListener("visibilitychange", run);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [enabled]);
}
