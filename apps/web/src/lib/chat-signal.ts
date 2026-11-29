/**
 * Tells open chat screens that a chat changed, so they fetch it again.
 *
 * The database does not let the public role read messages, so Realtime can't
 * pass rows to the browser. This signal carries only ids: the screens then load
 * the messages through server actions, which check who is asking.
 *
 * Server-only. Call it inside `after()`: it never throws.
 */
import { CHAT_INBOX_TOPIC, CHAT_SIGNAL_EVENT, chatTopic, type ChatSignal } from "@/lib/chat-topics";

export async function signalChat(signal: ChatSignal) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url?.startsWith("http") || !key || url.includes("placeholder")) return;
  try {
    const response = await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        messages: [chatTopic(signal.conversationId), CHAT_INBOX_TOPIC].map((topic) => ({
          topic,
          event: CHAT_SIGNAL_EVENT,
          payload: signal,
        })),
      }),
      signal: AbortSignal.timeout(5000),
    });
    // The screens also check on a timer, so a lost signal only delays a message.
    if (!response.ok) console.warn("[chat-signal] not delivered:", response.status);
  } catch (error) {
    console.warn("[chat-signal] not delivered:", error instanceof Error ? error.message : error);
  }
}
