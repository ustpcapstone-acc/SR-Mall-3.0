/**
 * The periods of the dashboard analytics, on the Philippine calendar, and the
 * bars each one is split into. Safe to import from client and server code.
 */
import { addDays, addMonths } from "@/lib/leasing";
import { formatPHDate, phDayStart, toPHDateInput } from "@/lib/ph-date";
import { systemNow } from "@/lib/clock";

export const PERIODS = { today: "Today", week: "This week", month: "This month", year: "This year" } as const;
export type Period = keyof typeof PERIODS;

export const isPeriod = (value: unknown): value is Period => typeof value === "string" && value in PERIODS;

/** One bar. `end` is the moment after the last one it covers. */
export type Bucket = { label: string; full: string; start: Date; end: Date };

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const span = (start: Date, end: Date) => {
  const last = addDays(end, -1);
  return toPHDateInput(start) === toPHDateInput(last) ? formatPHDate(start) : `${formatPHDate(start)} to ${formatPHDate(last)}`;
};

export function periodRange(period: Period, now: Date = systemNow()) {
  const today = toPHDateInput(now);
  const todayStart = phDayStart(today);
  let buckets: Bucket[];
  let label: string;

  if (period === "today") {
    buckets = [{ label: "Today", full: formatPHDate(todayStart), start: todayStart, end: addDays(todayStart, 1) }];
    label = formatPHDate(todayStart);
  } else if (period === "week") {
    // Monday to Sunday.
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    const monday = addDays(todayStart, -((weekday + 6) % 7));
    buckets = WEEKDAYS.map((name, i) => {
      const start = addDays(monday, i);
      return { label: name, full: `${name}, ${formatPHDate(start)}`, start, end: addDays(start, 1) };
    });
    label = span(monday, addDays(monday, 7));
  } else if (period === "month") {
    const first = phDayStart(`${today.slice(0, 7)}-01`);
    const next = addMonths(first, 1);
    buckets = [];
    for (let start = first; start < next; start = addDays(start, 7)) {
      const end = new Date(Math.min(addDays(start, 7).getTime(), next.getTime()));
      buckets.push({ label: `Week ${buckets.length + 1}`, full: span(start, end), start, end });
    }
    label = `${MONTHS[Number(today.slice(5, 7)) - 1]} ${today.slice(0, 4)}`;
  } else {
    const first = phDayStart(`${today.slice(0, 4)}-01-01`);
    buckets = MONTHS.map((name, i) => ({
      label: name.slice(0, 3),
      full: `${name} ${today.slice(0, 4)}`,
      start: addMonths(first, i),
      end: addMonths(first, i + 1),
    }));
    label = today.slice(0, 4);
  }

  const start = buckets[0].start;
  const end = buckets[buckets.length - 1].end;
  return {
    start,
    end,
    /** First and last day, "YYYY-MM-DD". */
    from: toPHDateInput(start),
    to: toPHDateInput(addDays(end, -1)),
    label,
    buckets,
  };
}

/** The bar a moment belongs to, or -1 outside the period. */
export const bucketOf = (buckets: Bucket[], date: Date | string) => {
  const at = new Date(date).getTime();
  return buckets.findIndex((b) => at >= b.start.getTime() && at < b.end.getTime());
};
