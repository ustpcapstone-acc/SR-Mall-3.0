/**
 * The system clock. Every date the system works out from "today" (due dates,
 * overdue, grace periods, reservation expiry, reminders) reads systemNow()
 * instead of new Date(), so the full admin can move it forward for a demo
 * (admin navbar, System time). Simulated time keeps ticking from the date set.
 *
 * The browser and the server each keep a copy of the offset: the server loads
 * it with syncClock() (lib/clock-server), the browser from the providers.
 * Safe to import from client and server code.
 */

export type ClockState = { enabled: boolean; offsetMs: number };

let state: ClockState = { enabled: false, offsetMs: 0 };

/** "Now" as the system sees it: the real time, or the simulated time. */
export function systemNow(): Date {
  return new Date(Date.now() + (state.enabled ? state.offsetMs : 0));
}

/** systemNow() in milliseconds. */
export function systemTime(): number {
  return Date.now() + (state.enabled ? state.offsetMs : 0);
}

export function applyClock(next: ClockState) {
  state = { enabled: !!next.enabled, offsetMs: next.enabled ? Number(next.offsetMs) || 0 : 0 };
}

export function clockState(): ClockState {
  return state;
}

/** The same moment for SQL, in place of now(). Built from a date only, never from input. */
export function sqlNow(): string {
  return `('${systemNow().toISOString()}'::timestamptz)`;
}
