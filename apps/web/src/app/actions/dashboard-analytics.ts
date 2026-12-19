"use server";

/** The charts under Revenue on the admin dashboard, for the chosen period. */
import { prisma } from "@srmall/database";
import { holds, requireStaffAny } from "@/lib/action-guard";
import { sumAmounts } from "@/lib/collections";
import { bucketOf, isPeriod, periodRange, type Period } from "@/lib/dashboard-analytics";
import { isPaid, isPastDue, type PeriodRow } from "@/lib/period-report";
import { buildPeriodReport } from "@/lib/period-report-server";
import { phDayStart } from "@/lib/ph-date";
import { systemNow } from "@/lib/clock";

export type AnalyticsPayment = {
  id: string;
  shopName: string;
  unitId: string | null;
  invoiceNumber: string;
  amount: number;
  paidAt: string;
  method: string;
  /** Which bar it is in. */
  bucket: number;
};

export type DashboardAnalyticsData = {
  period: Period;
  /** "November 2026" */
  label: string;
  bars: { label: string; full: string; amount: number; count: number }[];
  received: { amount: number; count: number };
  payments: AnalyticsPayment[];
  /** Bills and rent due in the period. */
  status: { key: "PAID" | "VERIFYING" | "DUE" | "OVERDUE"; label: string; amount: number; count: number }[];
  /** How many of those are rent with no bill sent yet. */
  noBill: number;
  methods: { label: string; amount: number; count: number }[];
  /** Units by floor, as they are today. */
  floors: { id: string; name: string; occupied: number; total: number }[];
  activity: { key: string; label: string; total: number; values: number[] }[];
  canOpenMonitoring: boolean;
};

const ACTIVITY = [
  ["bookings", "Event bookings", "EventInquiry"],
  ["requests", "Rent requests", "RentRequest"],
  ["complaints", "Complaints", "Complaint"],
  ["accounts", "New accounts", "User"],
] as const;

export async function getDashboardAnalyticsAction(period: Period) {
  try {
    const account = await requireStaffAny("dashboard");
    const chosen: Period = isPeriod(period) ? period : "month";
    const now = systemNow();
    const range = periodRange(chosen, now);
    const within = { gte: range.start, lt: range.end };

    const [paid, report, slots, floors, created] = await Promise.all([
      // Paid in the period. Older paid invoices have no paidAt, so their last update stands in.
      prisma.invoice.findMany({
        where: { status: "PAID", OR: [{ paidAt: within }, { paidAt: null, updatedAt: within }] },
        select: {
          id: true,
          invoiceNumber: true,
          amount: true,
          paidAt: true,
          updatedAt: true,
          unitId: true,
          paymentMethod: true,
          tenant: { select: { shopName: true } },
          lease: { select: { unitId: true, shop: { select: { shopName: true } } } },
        },
      }),
      buildPeriodReport({ date: range.from, start: range.start }, { date: range.to, start: phDayStart(range.to) }),
      prisma.areaSlot.findMany({ select: { floor: true, status: true } }),
      prisma.floor.findMany({ select: { id: true, name: true, level: true }, orderBy: { level: "asc" } }),
      // One query for the four counts: the connection pool is small on Vercel.
      prisma.$queryRawUnsafe<{ kind: string; createdAt: Date }[]>(
        ACTIVITY.map(([key, , table]) => `SELECT '${key}' AS "kind", "createdAt" FROM "${table}" WHERE "createdAt" >= $1 AND "createdAt" < $2`).join(
          " UNION ALL ",
        ),
        range.start,
        range.end,
      ),
    ]);

    const payments: AnalyticsPayment[] = paid
      .map((i) => {
        const paidAt = i.paidAt ?? i.updatedAt;
        return {
          id: i.id,
          shopName: i.lease?.shop?.shopName || i.tenant.shopName || "New shop",
          unitId: i.unitId ?? i.lease?.unitId ?? null,
          invoiceNumber: i.invoiceNumber,
          amount: Number(i.amount) || 0,
          paidAt: paidAt.toISOString(),
          method: i.paymentMethod || "Not recorded",
          bucket: bucketOf(range.buckets, paidAt),
        };
      })
      .sort((a, b) => b.paidAt.localeCompare(a.paidAt));

    const total = (list: { amount: number }[]) => ({ amount: sumAmounts(list), count: list.length });
    const statusOf = (r: PeriodRow) => (isPaid(r) ? "PAID" : r.state === "VERIFYING" ? "VERIFYING" : isPastDue(r, now) ? "OVERDUE" : "DUE");
    const STATUS = { PAID: "Paid", VERIFYING: "Being checked", DUE: "Due", OVERDUE: "Overdue" } as const;

    const methods = [...new Set(payments.map((p) => p.method))]
      .map((label) => ({ label, ...total(payments.filter((p) => p.method === label)) }))
      .sort((a, b) => b.amount - a.amount);

    const levels = new Map(floors.map((f, i) => [f.id, i]));
    const names = new Map(floors.map((f) => [f.id, f.name]));
    const byFloor = [...new Set(slots.map((s) => s.floor))]
      .sort((a, b) => (levels.get(a) ?? 999) - (levels.get(b) ?? 999) || a.localeCompare(b))
      .map((id) => {
        const units = slots.filter((s) => s.floor === id);
        return { id, name: names.get(id) ?? id, occupied: units.filter((s) => s.status === "OCCUPIED").length, total: units.length };
      });

    const data: DashboardAnalyticsData = {
      period: chosen,
      label: range.label,
      bars: range.buckets.map((b, i) => ({ label: b.label, full: b.full, ...total(payments.filter((p) => p.bucket === i)) })),
      received: total(payments),
      payments,
      status: (Object.keys(STATUS) as (keyof typeof STATUS)[]).map((key) => ({
        key,
        label: STATUS[key],
        ...total(report.rows.filter((r) => statusOf(r) === key)),
      })),
      noBill: report.rows.filter((r) => r.state === "NO_BILL").length,
      methods,
      floors: byFloor,
      activity: ACTIVITY.map(([key, label]) => {
        const mine = created.filter((c) => c.kind === key);
        return {
          key,
          label,
          total: mine.length,
          values: range.buckets.map((_, i) => mine.filter((c) => bucketOf(range.buckets, c.createdAt) === i).length),
        };
      }),
      canOpenMonitoring: holds(account, "tenant_monitoring", "payments"),
    };
    return { success: true as const, data };
  } catch (error) {
    console.error("[DASHBOARD_ANALYTICS_ERROR]:", error);
    return { success: false as const, error: "Couldn't load the analytics." };
  }
}
