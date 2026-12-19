/**
 * Shop sale posts (Tenant.postSales): when they show. Client/server safe.
 *
 * A post shows from the start of its `starts_at` day until the end of its
 * `ends_at` day in Philippine time (UTC+8). Older posts have no `starts_at`, so
 * they show from the day they were posted, and without `ends_at` they run until
 * the end of the day DEFAULT_SALE_DAYS days after their posting `date`.
 */
import { systemNow, systemTime } from "@/lib/clock";

export const DEFAULT_SALE_DAYS = 7;
export const SALE_TITLE_MAX = 120;
export const SALE_DETAILS_MAX = 500;

export interface PostSaleLike {
  date?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
}

export type SaleState = "RUNNING" | "SCHEDULED" | "ENDED";

export const SALE_STATE_LABEL: Record<SaleState, string> = {
  RUNNING: "Running",
  SCHEDULED: "Scheduled",
  ENDED: "Ended",
};

const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** A moment's calendar day in the Philippines, as YYYY-MM-DD. */
const dayOf = (moment: Date) => new Date(moment.getTime() + 8 * 3600_000).toISOString().slice(0, 10);

/** Today's date in the Philippines as YYYY-MM-DD (for date inputs). */
export function phToday(offsetDays = 0): string {
  return dayOf(new Date(systemTime() + offsetDays * 86_400_000));
}

const postedOn = (sale: PostSaleLike) => {
  const posted = sale.date ? new Date(sale.date) : systemNow();
  return Number.isNaN(posted.getTime()) ? systemNow() : posted;
};

/** The moment a post starts showing on the public page. */
export function saleStartsAt(sale: PostSaleLike): Date {
  const day = isDay(sale.starts_at) ? sale.starts_at : dayOf(postedOn(sale));
  return new Date(`${day}T00:00:00.000+08:00`);
}

/** The moment a post stops showing on the public page. */
export function saleEndsAt(sale: PostSaleLike): Date {
  if (isDay(sale.ends_at)) return new Date(`${sale.ends_at}T23:59:59.999+08:00`);
  // Older posts: end of the day DEFAULT_SALE_DAYS after posting (PH time).
  const day = dayOf(new Date(postedOn(sale).getTime() + DEFAULT_SALE_DAYS * 86_400_000));
  return new Date(`${day}T23:59:59.999+08:00`);
}

/** The start day as YYYY-MM-DD (Philippine time), for a date input. */
export const saleStartDateInput = (sale: PostSaleLike) => dayOf(saleStartsAt(sale));

/** The end day as YYYY-MM-DD (Philippine time), for a date input. */
export const saleEndDateInput = (sale: PostSaleLike) => dayOf(saleEndsAt(sale));

export function saleState(sale: PostSaleLike, now: Date = systemNow()): SaleState {
  if (saleEndsAt(sale).getTime() < now.getTime()) return "ENDED";
  // Only a chosen start date can hold a post back.
  if (isDay(sale.starts_at) && saleStartsAt(sale).getTime() > now.getTime()) return "SCHEDULED";
  return "RUNNING";
}

/** Whether shoppers see the post right now. */
export const isSaleActive = (sale: PostSaleLike, now: Date = systemNow()) => saleState(sale, now) === "RUNNING";

/** The dates that put an old post back on the public page, starting today. */
export const runAgainDates = () => ({
  date: systemNow().toISOString(),
  starts_at: phToday(),
  ends_at: phToday(DEFAULT_SALE_DAYS),
});

/** What a shop should still fix on a post, in plain words. */
export function saleWarnings(sale: PostSaleLike & { title?: string | null; image_url?: string | null }): string[] {
  const out: string[] = [];
  if (!sale.title?.trim()) out.push("Add a title, so shoppers know what the sale is.");
  if (!sale.image_url) out.push("Add a photo or video. Without one it is left out of the home page slideshow.");
  if (saleEndDateInput(sale) < saleStartDateInput(sale)) out.push("The end date is before the start date, so it will never show.");
  return out;
}

/** Posts as they are saved: text kept to a sensible length, dates well formed. */
export function cleanPostSales<T extends Record<string, unknown>>(posts: T[]): T[] {
  const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
  return posts
    .filter((post) => post && typeof post === "object")
    .map((post) => ({
      ...post,
      title: text(post.title, SALE_TITLE_MAX),
      details: text(post.details, SALE_DETAILS_MAX),
      starts_at: isDay(post.starts_at) ? post.starts_at : undefined,
      ends_at: isDay(post.ends_at) ? post.ends_at : undefined,
    }));
}

/** e.g. "Oct 14, 2026" in Philippine time. */
export function formatSaleDate(d: Date): string {
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "Asia/Manila" });
}
