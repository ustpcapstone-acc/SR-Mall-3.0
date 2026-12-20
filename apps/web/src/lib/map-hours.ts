/**
 * Opening hours picked from lists on the admin Mall Map page. They are saved
 * as plain words ("10:00 AM to 9:00 PM"), which is also what visitors read.
 */
export const ALL_DAY = "Open 24 hours";

/** 600 (minutes after midnight) to "10:00 AM". */
export function clockWords(minutes: number) {
  const h = Math.floor(minutes / 60) % 24;
  return `${h % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** Every half hour, starting at 5:00 AM so the usual hours come first. */
export const TIMES = Array.from({ length: 48 }, (_, i) => (300 + i * 30) % 1440);

export type PickedHours =
  | { kind: "none" }
  | { kind: "allday" }
  | { kind: "range"; opens: number; closes: number }
  /** Typed before the lists existed, and not a plain opening and closing time. */
  | { kind: "custom"; text: string };

const TIME = String.raw`(\d{1,2})(?::(\d{2}))?\s*(AM|PM)`;
const RANGE = new RegExp(`^${TIME}\\s*(?:to|-|–)\\s*${TIME}$`, "i");

function minutesOf(h: string, m: string | undefined, half: string): number | null {
  const hour = Number(h);
  const minute = Number(m ?? 0);
  if (hour < 1 || hour > 12 || minute > 59) return null;
  return ((hour % 12) + (half.toUpperCase() === "PM" ? 12 : 0)) * 60 + minute;
}

export function readHours(text: string | null | undefined): PickedHours {
  const t = (text ?? "").trim();
  if (!t) return { kind: "none" };
  if (t === ALL_DAY) return { kind: "allday" };
  const m = RANGE.exec(t);
  const opens = m && minutesOf(m[1], m[2], m[3]);
  const closes = m && minutesOf(m[4], m[5], m[6]);
  if (opens === null || closes === null) return { kind: "custom", text: t };
  return { kind: "range", opens, closes };
}

export const rangeWords = (opens: number, closes: number) => `${clockWords(opens)} to ${clockWords(closes)}`;

/** The closing time to start from once an opening time is picked: 9:00 PM, or 8 hours later for a night shop. */
export const usualClosing = (opens: number) => (opens < 1260 && opens >= 300 ? 1260 : (opens + 480) % 1440);
