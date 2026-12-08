"use client";

import { useEffect, useState } from "react";
import { getAdminTodoAction } from "@/app/actions/admin-todo";
import type { TodoItem } from "@/lib/admin-todo";
import { invalidateSharedRequest, sharedRequest } from "@/lib/shared-request";

/** Tell the To do list that staff just decided something. */
export const TODO_CHANGED_EVENT = "admin-todo-changed";
export const announceTodoChanged = () => {
  if (typeof window === "undefined") return;
  // Drop the shared answer once, so every list on screen reloads it with one call.
  invalidateSharedRequest(TODO_KEY);
  window.dispatchEvent(new Event(TODO_CHANGED_EVENT));
};

/*
 * The sidebar badges and the Dashboard's list both show this. They share one
 * request (Next.js sends a page's server calls one at a time, so a second copy
 * only makes the page wait). Kept for a few seconds: long enough for both to
 * use one answer, short enough that the minute refresh always asks again.
 */
const TODO_KEY = "admin-todo";
const loadTodo = () => sharedRequest(TODO_KEY, () => getAdminTodoAction(), 5_000);

/**
 * What is waiting on this admin account: null until it loads. Refreshes every
 * minute, when the tab comes back into view, and on `announceTodoChanged()`.
 */
export function useAdminTodo(userId?: string | null): TodoItem[] | null {
  const [items, setItems] = useState<TodoItem[] | null>(null);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    const load = () =>
      loadTodo()
        .then((res) => alive && res.success && setItems(res.data))
        .catch(() => {});
    void load();
    const timer = window.setInterval(load, 60_000);
    const onVisible = () => document.visibilityState === "visible" && void load();
    window.addEventListener(TODO_CHANGED_EVENT, load);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener(TODO_CHANGED_EVENT, load);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [userId]);

  return items;
}
