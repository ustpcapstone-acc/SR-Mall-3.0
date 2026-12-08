"use client";

import { useEffect, useState } from "react";
import { getAdminTodoAction } from "@/app/actions/admin-todo";
import type { TodoItem } from "@/lib/admin-todo";

/** Tell the To do list that staff just decided something. */
export const TODO_CHANGED_EVENT = "admin-todo-changed";
export const announceTodoChanged = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(TODO_CHANGED_EVENT));
};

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
      getAdminTodoAction()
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
