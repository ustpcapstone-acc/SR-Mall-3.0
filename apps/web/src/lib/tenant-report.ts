/**
 * The tenant reports under Tenant Monitoring → Download Report: monthly,
 * yearly, all-time and one tenant's. Safe to import from client and server code.
 *
 * A paid bill counts on the day it was paid and an unpaid bill on its due day,
 * the same as Payment history. Cancelled bills are left out.
 */
import { sumAmounts } from "@/lib/collections";
import { reportStatus, type ReportStatus } from "@/lib/leasing";
import { toPHDateInput } from "@/lib/ph-date";
import { rentOf, type RentLease, type RentSlot } from "@/lib/tenant-rent";
import { systemNow } from "@/lib/clock";

/** No year means all records. `month` is 0 to 11. */
export type ReportFilter = { year?: number; month?: number; tenantId?: string };

export type ReportPayment = {
  id: string;
  tenantId: string;
  invoiceNumber: string;
  shopName: string;
  unitId: string | null;
  /** What the bill is for, e.g. "Nov 2026". */
  billedFor: string;
  dueDate: string;
  paidAt: string | null;
  method: string | null;
  referenceNo: string | null;
  amount: number;
  status: ReportStatus;
};

/** How a tenant's bills in the period stand, worst first. */
export type Standing = "Overdue" | "Rejected" | "Being checked" | "Due" | "Paid" | "No bills";

export type ReportTenant = {
  id: string;
  shopName: string;
  owner: string;
  category: string;
  /** The account status, e.g. ACTIVE or PAST. */
  accountStatus: string;
  unit: string;
  floor: string;
  floorOrder: number;
  sqm: number;
  monthlyRent: number;
  paid: number;
  unpaid: number;
  /** The oldest due date among the unpaid bills. */
  unpaidSince: string | null;
  standing: Standing;
  paidThrough: string | null;
};

export type TenantReport = {
  filter: ReportFilter;
  tenants: ReportTenant[];
  payments: ReportPayment[];
};

/** One tenant as read from the database. */
export type ReportSource = {
  id: string;
  shopName: string;
  category: string | null;
  status: string;
  unitId: string | null;
  createdAt: Date;
  user: { name: string | null; email: string } | null;
  leases: RentLease[];
  invoices: {
    id: string;
    invoiceNumber: string;
    month: string;
    amount: number;
    status: string;
    dueDate: Date;
    paidAt: Date | null;
    updatedAt: Date;
    paymentMethod: string | null;
    referenceNo: string | null;
    unitId: string | null;
    lease: { unitId: string; shop: { shopName: string } | null } | null;
  }[];
};

type Floor = { id: string; name: string; level: number };

/** Statuses of tenants who rent now (applicants and past tenants are not). */
const CURRENT = ["ACTIVE", "INACTIVE", "SUSPENDED"];
const NO_UNIT = ["PENDING", "PENDING_ASSIGNMENT", "UNASSIGNED"];
export const NO_FLOOR = "No floor";

export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** The first characters of a day in the period, e.g. "2026-11". Empty for all records. */
function periodPrefix({ year, month }: ReportFilter) {
  if (year === undefined) return "";
  return month === undefined ? `${year}-` : `${year}-${String(month + 1).padStart(2, "0")}`;
}

/** The day a bill counts on. */
export const countsOn = (p: Pick<ReportPayment, "paidAt" | "dueDate">) => p.paidAt ?? p.dueDate;

function standingOf(list: ReportPayment[]): Standing {
  const has = (status: ReportStatus) => list.some((p) => p.status === status);
  if (has("OVERDUE")) return "Overdue";
  if (has("REJECTED")) return "Rejected";
  if (has("CHECKING")) return "Being checked";
  if (has("DUE")) return "Due";
  return list.length ? "Paid" : "No bills";
}

export function buildTenantReport(
  sources: ReportSource[],
  slots: (RentSlot & { floor: string | null })[],
  floors: Floor[],
  filter: ReportFilter,
  now: Date = systemNow(),
): TenantReport {
  const prefix = periodPrefix(filter);
  const report: TenantReport = { filter, tenants: [], payments: [] };

  for (const t of sources) {
    if (filter.tenantId && t.id !== filter.tenantId) continue;
    const rent = rentOf(t, slots);
    const units = rent.units.filter((u) => !NO_UNIT.includes(u));

    const payments: ReportPayment[] = t.invoices
      .filter((i) => i.status !== "VOID")
      .map((i) => ({
        id: i.id,
        tenantId: t.id,
        invoiceNumber: i.invoiceNumber,
        // A unit with its own shop is listed under that shop's name.
        shopName: i.lease?.shop?.shopName || t.shopName || "New shop",
        unitId: i.unitId ?? i.lease?.unitId ?? units[0] ?? null,
        billedFor: i.month,
        dueDate: i.dueDate.toISOString(),
        // Older paid bills have no paid date, so their last update stands in.
        paidAt: i.status === "PAID" ? (i.paidAt ?? i.updatedAt).toISOString() : null,
        method: i.paymentMethod,
        referenceNo: i.referenceNo,
        amount: Number(i.amount) || 0,
        status: reportStatus(i.status, i.dueDate, now),
      }))
      .filter((p) => toPHDateInput(countsOn(p)).startsWith(prefix));

    // Listed: anyone with a bill in the period, and current tenants who had
    // already joined by then. Asking for one tenant always lists them.
    const joined = !prefix || toPHDateInput(t.createdAt).slice(0, prefix.length) <= prefix;
    if (!filter.tenantId && !payments.length && !(CURRENT.includes(t.status) && joined)) continue;

    const slot = slots.find((s) => s.unit_id === (units[0] ?? t.unitId));
    const floor = floors.find((f) => f.id === slot?.floor);
    const unpaid = payments.filter((p) => p.status !== "PAID");

    report.payments.push(...payments);
    report.tenants.push({
      id: t.id,
      shopName: t.shopName || "New shop",
      owner: t.user?.name || t.user?.email || "Not on file",
      category: t.category || "Other",
      accountStatus: t.status,
      unit: units.join(", ") || "No unit",
      floor: floor?.name ?? NO_FLOOR,
      floorOrder: floor?.level ?? Number.MAX_SAFE_INTEGER,
      sqm: rent.sqm,
      monthlyRent: rent.monthlyRent,
      paid: sumAmounts(payments.filter((p) => p.status === "PAID")),
      unpaid: sumAmounts(unpaid),
      unpaidSince: unpaid.map((p) => p.dueDate).sort()[0] ?? null,
      standing: standingOf(payments),
      paidThrough: rent.paidThrough?.toISOString() ?? null,
    });
  }

  const byName = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
  // By floor, then shop name from A to Z.
  report.tenants.sort((a, b) => a.floorOrder - b.floorOrder || byName(a.floor, b.floor) || byName(a.shopName, b.shopName));
  report.payments.sort((a, b) => countsOn(a).localeCompare(countsOn(b)) || byName(a.shopName, b.shopName));
  return report;
}

export function reportTotals({ tenants, payments }: TenantReport) {
  const paid = payments.filter((p) => p.status === "PAID");
  const unpaid = payments.filter((p) => p.status !== "PAID");
  return {
    tenants: tenants.length,
    active: tenants.filter((t) => t.accountStatus === "ACTIVE").length,
    sqm: tenants.reduce((sum, t) => sum + t.sqm, 0),
    monthlyRent: sumAmounts(tenants.map((t) => ({ amount: t.monthlyRent }))),
    paid: { count: paid.length, amount: sumAmounts(paid) },
    unpaid: { count: unpaid.length, amount: sumAmounts(unpaid) },
  };
}

/** Month by month: all twelve for a year, otherwise the months that have bills. */
export function reportMonths(report: TenantReport) {
  const { year } = report.filter;
  const keys =
    year !== undefined
      ? MONTH_NAMES.map((_, i) => periodPrefix({ year, month: i }))
      : [...new Set(report.payments.map((p) => toPHDateInput(countsOn(p)).slice(0, 7)))].sort();
  return keys.map((key) => {
    const list = report.payments.filter((p) => toPHDateInput(countsOn(p)).startsWith(key));
    const paid = list.filter((p) => p.status === "PAID");
    const unpaid = list.filter((p) => p.status !== "PAID");
    return {
      label: `${MONTH_NAMES[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}`,
      paid: { count: paid.length, amount: sumAmounts(paid) },
      unpaid: { count: unpaid.length, amount: sumAmounts(unpaid) },
    };
  });
}

/** The heading, the period line and the file name of a report. */
export function reportNames({ filter, tenants }: TenantReport, today: string = toPHDateInput(systemNow())) {
  const { year, month, tenantId } = filter;
  if (tenantId) {
    const shop = tenants[0]?.shopName ?? "Tenant";
    const slug = shop.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "Tenant";
    return { title: "Tenant Report", period: `${shop}, all records`, file: `SR-Tenant-Report-${slug}-${today}.pdf` };
  }
  if (year === undefined) {
    return { title: "All-Time Tenant Report", period: "All records", file: `SR-Tenant-Report-All-Time-${today}.pdf` };
  }
  if (month === undefined) {
    return { title: "Yearly Tenant Report", period: `January to December ${year}`, file: `SR-Tenant-Report-${year}.pdf` };
  }
  return {
    title: "Monthly Tenant Report",
    period: `${MONTH_NAMES[month]} ${year}`,
    file: `SR-Tenant-Report-${periodPrefix(filter)}.pdf`,
  };
}
