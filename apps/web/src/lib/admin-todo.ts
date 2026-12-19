/**
 * The admin To do list: what is waiting on staff, where to open it, and how long
 * it has waited. Safe to import from client and server code.
 */
import type { StaffPermission } from "@/lib/permissions";
import { toPHDateInput } from "@/lib/ph-date";
import { systemNow } from "@/lib/clock";

/** How the oldest date reads: waiting since, late since, or ending on. */
export type TodoKind = "waiting" | "late" | "ending";

export type TodoKey = "slips" | "overdue" | "rentRequests" | "applications" | "verify" | "reservations" | "events" | "leases" | "complaints" | "promos";

type Def = {
  label: string;
  detail: string;
  href: string;
  kind: TodoKind;
  /** Any one of these opens the page. */
  permissions: StaffPermission[];
  /** The sidebar page this adds a count to, when it is a decision someone must make. */
  badge?: string;
};

export const TODO: Record<TodoKey, Def> = {
  slips: { label: "Payment proofs to check", detail: "Tenants uploaded proof of payment", href: "/admindashboard/tenant-monitoring?payment=verifying", kind: "waiting", permissions: ["payments"], badge: "/admindashboard/payments" },
  overdue: { label: "Overdue bills", detail: "Past the due day and not paid", href: "/admindashboard/payments", kind: "late", permissions: ["payments"] },
  rentRequests: { label: "Rent requests", detail: "Tenants asking for a space", href: "/admindashboard/rent-requests", kind: "waiting", permissions: ["leasing"], badge: "/admindashboard/rent-requests" },
  applications: { label: "Tenant applications", detail: "Customers waiting to be accepted as tenants", href: "/admindashboard/tenant-applications", kind: "waiting", permissions: ["tenant_monitoring", "leasing"], badge: "/admindashboard/tenant-applications" },
  verify: { label: "Accounts to verify", detail: "Tenant accounts waiting for their documents to be checked", href: "/admindashboard/tenant-monitoring", kind: "waiting", permissions: ["tenant_monitoring"], badge: "/admindashboard/tenant-monitoring" },
  reservations: { label: "Space reservations", detail: "Released automatically after 2 days", href: "/admindashboard/bookings?tab=reservation", kind: "waiting", permissions: ["bookings"], badge: "/admindashboard/bookings" },
  events: { label: "Event inquiries", detail: "Booking requests from customers", href: "/admindashboard/bookings?tab=event", kind: "waiting", permissions: ["bookings"], badge: "/admindashboard/bookings" },
  leases: { label: "Leases ending soon", detail: "Ending within 7 days, or already past", href: "/admindashboard/renewals", kind: "ending", permissions: ["leasing", "payments"], badge: "/admindashboard/renewals" },
  complaints: { label: "New complaints", detail: "Not started yet", href: "/admindashboard/complaints", kind: "waiting", permissions: ["complaints"] },
  promos: { label: "Promos to review", detail: "Tenant promotions awaiting approval", href: "/admindashboard/ad-scheduler", kind: "waiting", permissions: ["ads"], badge: "/admindashboard/ad-scheduler" },
};

export const TODO_KEYS = Object.keys(TODO) as TodoKey[];

export type TodoItem = { key: TodoKey; count: number; /** ISO date of the oldest (or soonest) one. */ oldest: string | null };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Whole Philippine days from one day to another. */
export const phDaysBetween = (from: string | Date, to: string | Date) =>
  Math.round((Date.parse(toPHDateInput(to)) - Date.parse(toPHDateInput(from))) / 86400000);

/** How long the oldest one has waited, in words. */
export function todoAge(kind: TodoKind, oldest: string | null, now: Date = systemNow()): string {
  if (!oldest) return "";
  const days = phDaysBetween(oldest, now);
  if (kind === "ending") {
    if (days > 0) return `Longest past its end date: ${plural(days, "day")}`;
    return days === 0 ? "One ends today" : `Next ends in ${plural(-days, "day")}`;
  }
  const lead = kind === "late" ? "Longest overdue" : "Oldest waiting";
  return days <= 0 ? (kind === "late" ? "Due today" : "Oldest came in today") : `${lead}: ${plural(days, "day")}`;
}

/** True when the oldest one has waited at least `days` days (or an ending lease is already past). */
export const todoIsOld = (kind: TodoKind, oldest: string | null, now: Date = systemNow()) =>
  !!oldest && phDaysBetween(oldest, now) >= (kind === "ending" ? 1 : kind === "late" ? 1 : 2);

/** Sidebar page to the number of decisions waiting there. */
export function badgeCounts(items: TodoItem[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of items) {
    const page = TODO[item.key].badge;
    if (page) out[page] = (out[page] ?? 0) + item.count;
  }
  return out;
}
