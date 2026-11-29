"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAutoRefresh } from "@/lib/use-auto-refresh";

/** The value a moment after it stops changing, so typing doesn't ask the server on every key. */
export function useDebounced<T>(value: T, delay = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/** The current page, back to 1 whenever the search or a filter changes. */
export function usePageFor(...filters: unknown[]) {
  const key = JSON.stringify(filters);
  const [state, setState] = useState({ key, page: 1 });
  if (state.key !== key) setState({ key, page: 1 });
  const setPage = (page: number) => setState({ key, page });
  return [state.key === key ? state.page : 1, setPage] as const;
}

type Result<D> = { success: true; data: D } | { success: false; error?: string };

type LiveOptions<Q> = {
  /** Also ask again quietly every minute and when the tab is shown again. */
  live?: boolean;
  /** The query for those quiet rounds, if it differs from the one on screen. */
  refreshQuery?: (query: Q) => Q;
};

/**
 * Loads from the server again whenever the query changes. An answer that arrives
 * after a newer request is ignored.
 */
export function useServerData<Q, D>(
  query: Q,
  fetcher: (query: Q) => Promise<Result<D>>,
  initial: D | null = null,
  { live = false, refreshQuery }: LiveOptions<Q> = {},
) {
  const [data, setData] = useState<D | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const latest = useRef(0);
  const running = useRef(0);
  const request = useRef({ query, fetcher, refreshQuery });
  request.current = { query, fetcher, refreshQuery };

  /** `quiet` shows no spinner, and keeps what is on screen if it fails. */
  const load = useCallback(async (quiet: boolean) => {
    // A request already on its way will bring the news.
    if (quiet && running.current > 0) return;
    const id = ++latest.current;
    running.current++;
    if (!quiet) setLoading(true);
    try {
      const { query, fetcher, refreshQuery } = request.current;
      const result = await fetcher(quiet && refreshQuery ? refreshQuery(query) : query);
      if (id !== latest.current) return;
      if (result.success) {
        setData(result.data);
        setError(null);
      } else if (!quiet) {
        setError(result.error || "Couldn't load this list.");
      }
    } catch {
      if (id === latest.current && !quiet) setError("Couldn't load this list. Check your connection.");
    } finally {
      running.current--;
      if (id === latest.current) setLoading(false);
    }
  }, []);

  const reload = useCallback(() => load(false), [load]);

  const key = JSON.stringify(query);
  useEffect(() => {
    void reload();
  }, [key, reload]);

  useAutoRefresh(() => load(true), live);

  return { data, setData, error, loading, reload };
}
