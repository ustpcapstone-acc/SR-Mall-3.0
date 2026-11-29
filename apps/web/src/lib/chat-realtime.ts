"use client";

/**
 * Supabase Realtime for SR-Mall chat.
 *
 * The server broadcasts a small "this chat changed" signal after a message is
 * sent or taken back (lib/chat-signal.ts), and the screen loads the messages
 * again. Screens also check on a timer, so nothing depends on the signal alone.
 *
 * Guarantees:
 *  - ONE channel per conversation, no matter how many effects subscribe to it.
 *  - Unsubscribing the last listener disposes the channel (no leaked sockets).
 *  - Automatic reconnection with exponential backoff if the channel drops.
 */

import { supabase } from "@/utils/supabase";
import { CHAT_INBOX_TOPIC, CHAT_SIGNAL_EVENT, chatTopic, type ChatSignal } from "@/lib/chat-topics";

export type { ChatSignal };

type Listener = (signal: ChatSignal) => void;

interface ChannelEntry {
  topic: string;
  channel: ReturnType<typeof supabase.channel> | null;
  listeners: Set<Listener>;
  retryTimer: ReturnType<typeof setTimeout> | null;
  attempts: number;
}

/** topic → open channel (at most one). */
const registry = new Map<string, ChannelEntry>();

const MAX_RETRY_DELAY_MS = 30_000;

/** Realtime is usable only when a real Supabase project is configured. */
export function isChatRealtimeConfigured(): boolean {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return false;
    if (url.includes("placeholder") || key.includes("placeholder")) return false;
    if (!url.startsWith("http")) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Calls `onSignal` when one of these conversations changes.
 * Returns an unsubscribe function, call it from the effect cleanup.
 */
export function subscribeToConversation(conversationIds: Array<string | null | undefined>, onSignal: Listener): () => void {
  const ids = Array.from(new Set(conversationIds.filter((id): id is string => Boolean(id && id.trim()))));
  const detach = ids.map((id) => listen(chatTopic(id), onSignal));
  return () => detach.forEach((fn) => fn());
}

/**
 * Calls `onSignal` when any chat changes, including ones not in a list yet
 * (a customer opening a brand-new chat). Listeners typically refresh their list.
 */
export function subscribeToInbox(onSignal: Listener): () => void {
  return listen(CHAT_INBOX_TOPIC, onSignal);
}

function listen(topic: string, listener: Listener): () => void {
  if (!isChatRealtimeConfigured()) return () => {};

  let entry = registry.get(topic);
  if (!entry) {
    entry = { topic, channel: null, listeners: new Set(), retryTimer: null, attempts: 0 };
    registry.set(topic, entry);
    openChannel(entry);
  }
  const current = entry;
  // A wrapper, so the same function can subscribe twice and leave once.
  const own: Listener = (signal) => listener(signal);
  current.listeners.add(own);

  return () => {
    current.listeners.delete(own);
    if (current.listeners.size === 0) dispose(current);
  };
}

function openChannel(entry: ChannelEntry): void {
  const channel = supabase.channel(entry.topic);
  entry.channel = channel;
  channel
    .on("broadcast", { event: CHAT_SIGNAL_EVENT }, (message) => {
      const signal = message?.payload as ChatSignal | undefined;
      if (!signal?.id || !signal.conversationId) return;
      entry.listeners.forEach((listener) => {
        try {
          listener(signal);
        } catch (err) {
          console.error("Chat signal handler failed:", err);
        }
      });
    })
    .subscribe((status: string) => {
      // A channel that was replaced or closed on purpose reports too: ignore it.
      if (entry.channel !== channel) return;
      if (status === "SUBSCRIBED") entry.attempts = 0;
      else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") reconnect(entry);
    });
}

/** Exponential backoff (1s → 30s) until the channel comes back. */
function reconnect(entry: ChannelEntry): void {
  if (entry.retryTimer || registry.get(entry.topic) !== entry) return;
  const delay = Math.min(MAX_RETRY_DELAY_MS, 1000 * 2 ** Math.min(entry.attempts, 5));
  entry.attempts += 1;
  entry.retryTimer = setTimeout(() => {
    entry.retryTimer = null;
    if (registry.get(entry.topic) !== entry) return;
    close(entry);
    openChannel(entry);
  }, delay);
}

function close(entry: ChannelEntry): void {
  const channel = entry.channel;
  entry.channel = null;
  if (!channel) return;
  try {
    void supabase.removeChannel(channel);
  } catch {
    /* channel already gone */
  }
}

function dispose(entry: ChannelEntry): void {
  if (entry.retryTimer) {
    clearTimeout(entry.retryTimer);
    entry.retryTimer = null;
  }
  if (registry.get(entry.topic) === entry) registry.delete(entry.topic);
  close(entry);
}
