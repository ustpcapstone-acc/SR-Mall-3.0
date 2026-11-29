/** Names shared by the server that sends chat signals and the screens that listen. */

/** How often an open chat checks for new messages, in case a signal was missed. */
export const CHAT_POLL_MS = 15_000;

export const CHAT_SIGNAL_EVENT = "changed";
export const CHAT_INBOX_TOPIC = "sr-mall-chat-inbox";
export const chatTopic = (conversationId: string) => `sr-mall-chat::${conversationId}`;

/** What changed. Ids only, never the message itself. */
export type ChatSignal = {
  /** The message id. */
  id: string;
  conversationId: string;
  /** The message was taken back. */
  removed?: boolean;
};
