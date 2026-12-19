/**
 * Emails sent inside holdEmails() are not sent, only logged. Scheduled jobs
 * run this way while the system clock is simulated, so real tenants on the
 * live database are never emailed about a demo date (lib/gmail checks it).
 */
import { AsyncLocalStorage } from "node:async_hooks";

const held = new AsyncLocalStorage<boolean>();

export function holdEmails<T>(fn: () => Promise<T>): Promise<T> {
  return held.run(true, fn);
}

export function emailsHeld(): boolean {
  return held.getStore() === true;
}
