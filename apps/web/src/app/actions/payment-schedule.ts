"use server";

/**
 * Payment schedules: every invoice as a dated instalment with its status.
 * Admin ledger (all tenants) for Tenant Monitoring, and a tenant's own
 * schedule for their Payments page.
 */
import { billsInWorkspace } from "@/lib/workspace-server";
import { shopNames } from "@/lib/shops";
import { prisma } from "@srmall/database";
import { requireStaffAny, requireStore } from "@/lib/action-guard";
import { PAYMENT_STAFF } from "@/lib/payments-server";
import { PAYMENTS_SQL, buildPeriodReport, inPH, type RawPayment } from "@/lib/period-report-server";
import type { CollectionReport } from "@/lib/collections";
import { invoiceStatus, type InvoiceLine } from "@/lib/leasing";
import { toLogEntry, type PaymentLogEntry } from "@/lib/payments";
import { phDayStart, toPHDateInput } from "@/lib/ph-date";
import { PAGE_SIZE, clampPage, likeText } from "@/lib/paging";
import { sqlNow, systemNow } from "@/lib/clock";

export type ScheduleStatus = "PAID" | "DUE" | "OVERDUE" | "VERIFYING" | "REJECTED";

export interface ScheduleEntry {
  id: string;
  invoiceNumber: string;
  /** Billing month label, e.g. "Oct 2026". */
  month: string;
  amount: number;
  status: ScheduleStatus;
  dueDate: string;
  paidAt: string | null;
  referenceNo: string | null;
  /** Position in this tenant's schedule, oldest first (1-based). */
  index: number;
  total: number;
}

export interface LedgerTenant {
  id: string;
  shopName: string;
  unitId: string;
  logoUrl: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
  entries: ScheduleEntry[];
  /** Contracts that were not cancelled, newest first. */
  contracts: { id: string; unitId: string; startDate: string; endDate: string }[];
}

type Row = {
  id: string;
  invoiceNumber: string;
  month: string;
  amount: number;
  status: string;
  dueDate: Date;
  paidAt: Date | null;
  updatedAt: Date;
  referenceNo: string | null;
  tenantId: string;
  leaseId: string | null;
  unitId: string | null;
};

function statusOf(r: Row, now: Date): ScheduleStatus {
  if (r.status === "PAID") return "PAID";
  if (r.status === "REVIEWING") return "VERIFYING";
  if (r.status === "REJECTED") return "REJECTED";
  return invoiceStatus(r.status, r.dueDate, now) === "OVERDUE" ? "OVERDUE" : "DUE";
}

/** One tenant's invoices as a numbered schedule (oldest first). */
function toEntries(rows: Row[], now: Date): ScheduleEntry[] {
  // Cancelled bills are not part of the schedule.
  const sorted = rows.filter((r) => r.status !== "VOID").sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());
  return sorted.map((r, i) => {
    const status = statusOf(r, now);
    return {
      id: r.id,
      invoiceNumber: r.invoiceNumber,
      month: r.month,
      amount: Number(r.amount) || 0,
      status,
      dueDate: new Date(r.dueDate).toISOString(),
      // Older paid invoices predate paidAt; their last update is the best record.
      paidAt: status === "PAID" ? new Date(r.paidAt || r.updatedAt).toISOString() : null,
      referenceNo: r.referenceNo,
      index: i + 1,
      total: sorted.length,
    };
  });
}

const ROW_SQL = `SELECT "id","invoiceNumber","month","amount","status","dueDate","paidAt","updatedAt","referenceNo","tenantId","leaseId","unitId" FROM "Invoice"`;

/** Admin: every tenant with their payment schedule. */
export async function getPaymentLedgerAction(_adminUserId?: string) {
  try {
    await requireStaffAny(...PAYMENT_STAFF);

    const [rows, tenants, contracts] = await Promise.all([
      prisma.$queryRawUnsafe<Row[]>(ROW_SQL),
      prisma.tenant.findMany({
        where: { status: { in: ["ACTIVE", "INACTIVE", "SUSPENDED", "PAST"] } },
        select: { id: true, shopName: true, unitId: true, logoUrl: true, user: { select: { name: true, email: true } } },
        orderBy: { shopName: "asc" },
      }),
      prisma.contract.findMany({
        where: { cancelledAt: null },
        select: { id: true, unitId: true, startDate: true, endDate: true, lease: { select: { tenantId: true } } },
        orderBy: { startDate: "desc" },
      }),
    ]);
    const now = systemNow();
    const byTenant = new Map<string, Row[]>();
    for (const r of rows) {
      const list = byTenant.get(r.tenantId) || [];
      list.push(r);
      byTenant.set(r.tenantId, list);
    }
    const data: LedgerTenant[] = tenants.map((t) => ({
      id: t.id,
      shopName: t.shopName,
      unitId: t.unitId,
      logoUrl: t.logoUrl,
      ownerName: t.user?.name ?? null,
      ownerEmail: t.user?.email ?? null,
      entries: toEntries(byTenant.get(t.id) || [], now),
      contracts: contracts
        .filter((c) => c.lease.tenantId === t.id)
        .map((c) => ({ id: c.id, unitId: c.unitId, startDate: c.startDate.toISOString(), endDate: c.endDate.toISOString() })),
    }));
    return { success: true as const, data };
  } catch (error) {
    console.error("[PAYMENT_LEDGER_ERROR]:", error);
    return { success: false as const, error: "Couldn't load payments." };
  }
}

export type PaymentState = ScheduleStatus | "VOID";

/** One invoice in the admin Payment history list. */
export interface PaymentRecord {
  id: string;
  invoiceNumber: string;
  month: string;
  amount: number;
  state: PaymentState;
  dueDate: string;
  paidAt: string | null;
  method: string | null;
  referenceNo: string | null;
  /** Staff member who accepted the payment (none for older records). */
  acceptedBy: string | null;
  /** The deposit slip waiting to be checked, if there is one. */
  slipUrl: string | null;
  /** Covers a rent period of a lease. */
  rentBill: boolean;
  /** With the period below, tells an advance payment apart. */
  description: string | null;
  leaseId: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  shopName: string;
  logoUrl: string | null;
  unitId: string | null;
}

const MONTH_SQL = `to_char(${inPH('"date"')}, 'YYYY-MM')`;

const toRecord = (r: RawPayment): PaymentRecord => ({
  ...r,
  dueDate: new Date(r.dueDate).toISOString(),
  paidAt: r.paidAt ? new Date(r.paidAt).toISOString() : null,
  periodStart: r.periodStart ? new Date(r.periodStart).toISOString() : null,
  periodEnd: r.periodEnd ? new Date(r.periodEnd).toISOString() : null,
});

const TODAY_PH = () => `(${sqlNow()} AT TIME ZONE 'Asia/Manila')::date`;

/** Bills still owed, by where they stand. A rejected proof leaves its bill owed. */
const UNPAID = {
  ALL: `"state" IN ('DUE', 'OVERDUE', 'REJECTED', 'VERIFYING')`,
  OVERDUE: `("state" = 'OVERDUE' OR ("state" = 'REJECTED' AND ${inPH('"dueDate"')}::date < ${TODAY_PH()}))`,
  UPCOMING: `("state" = 'DUE' OR ("state" = 'REJECTED' AND ${inPH('"dueDate"')}::date >= ${TODAY_PH()}))`,
  VERIFYING: `"state" = 'VERIFYING'`,
};

export type UnpaidFilter = keyof typeof UNPAID;

/** Admin: one page of the bills still owed, the earliest due date first. */
export async function getUnpaidBillsAction(input: { search?: string; filter?: string; page?: number } = {}) {
  try {
    await requireStaffAny(...PAYMENT_STAFF);
    const wanted = String(input?.filter ?? "ALL");
    const filter: UnpaidFilter = Object.hasOwn(UNPAID, wanted) ? (wanted as UnpaidFilter) : "ALL";
    const search = likeText(input?.search);
    const params: unknown[] = search ? [`%${search}%`] : [];
    const found = search ? `("shopName" ILIKE $1 OR "invoiceNumber" ILIKE $1 OR "unitId" ILIKE $1 OR "referenceNo" ILIKE $1)` : "TRUE";

    const columns = Object.entries(UNPAID)
      .map(([name, when]) => `COUNT(*) FILTER (WHERE ${when})::int AS "${name}"`)
      .join(", ");
    const [totals] = await prisma.$queryRawUnsafe<(Record<UnpaidFilter, number> & { amount: number })[]>(
      `${PAYMENTS_SQL} SELECT ${columns}, COALESCE(SUM("amount") FILTER (WHERE ${UNPAID[filter]}), 0)::float AS "amount" FROM d WHERE ${found}`,
      ...params,
    );
    const { amount, ...counts } = totals;
    const total = counts[filter];
    const page = clampPage(input?.page, total);
    const rows = await prisma.$queryRawUnsafe<RawPayment[]>(
      `${PAYMENTS_SQL} SELECT * FROM d WHERE ${found} AND ${UNPAID[filter]} ORDER BY "dueDate", "id" LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`,
      ...params,
    );
    return { success: true as const, data: { rows: rows.map(toRecord), counts, total, amount, page } };
  } catch (error) {
    console.error("[UNPAID_BILLS_ERROR]:", error);
    return { success: false as const, error: "Couldn't load the unpaid bills." };
  }
}

/** How many payment proofs the home screen lists. */
const QUEUE_SIZE = 20;

export type PaymentOverview = {
  slips: { count: number; amount: number; rows: PaymentRecord[] };
  overdue: { count: number; amount: number };
  today: { count: number; amount: number };
  month: { count: number; amount: number };
};

/** The Payments home screen: what is waiting, and what came in today and this month. */
export async function getPaymentOverviewAction() {
  try {
    await requireStaffAny(...PAYMENT_STAFF);
    const now = `(${sqlNow()} AT TIME ZONE 'Asia/Manila')`;
    const groups = {
      slips: `"state" = 'VERIFYING'`,
      overdue: UNPAID.OVERDUE,
      today: `"state" = 'PAID' AND ${inPH('"paidAt"')}::date = ${now}::date`,
      month: `"state" = 'PAID' AND to_char(${inPH('"paidAt"')}, 'YYYY-MM') = to_char(${now}, 'YYYY-MM')`,
    };
    const columns = Object.entries(groups)
      .map(
        ([name, when]) =>
          `COUNT(*) FILTER (WHERE ${when})::int AS "${name}Count", COALESCE(SUM("amount") FILTER (WHERE ${when}), 0)::float AS "${name}Amount"`,
      )
      .join(", ");
    const [[t], slips] = await Promise.all([
      prisma.$queryRawUnsafe<Record<string, number>[]>(`${PAYMENTS_SQL} SELECT ${columns} FROM d`),
      // The proof waiting longest comes first.
      prisma.$queryRawUnsafe<RawPayment[]>(`${PAYMENTS_SQL} SELECT * FROM d WHERE ${groups.slips} ORDER BY "changedAt", "id" LIMIT ${QUEUE_SIZE}`),
    ]);
    const data: PaymentOverview = {
      slips: { count: t.slipsCount, amount: t.slipsAmount, rows: slips.map(toRecord) },
      overdue: { count: t.overdueCount, amount: t.overdueAmount },
      today: { count: t.todayCount, amount: t.todayAmount },
      month: { count: t.monthCount, amount: t.monthAmount },
    };
    return { success: true as const, data };
  } catch (error) {
    console.error("[PAYMENT_OVERVIEW_ERROR]:", error);
    return { success: false as const, error: "Couldn't load the payments overview." };
  }
}

export type PaymentCharts = {
  /** Money received in each of the last six months, oldest first (YYYY-MM). */
  months: { month: string; amount: number; count: number }[];
  /** Bills that fall due this month, by where they stand. */
  status: { key: "PAID" | "VERIFYING" | "DUE" | "OVERDUE"; amount: number; count: number }[];
  /** The shops with the most unpaid, over every month. */
  owing: { shopName: string; units: string; amount: number; count: number; overdue: number }[];
};

/** How many shops the "owe the most" list shows. */
const MOST_OWING = 5;

/** The charts on the Payments page. */
export async function getPaymentChartsAction() {
  try {
    await requireStaffAny(...PAYMENT_STAFF);
    const thisMonth = `date_trunc('month', ${TODAY_PH()}::timestamp)`;
    const [months, bills, owing] = await Promise.all([
      prisma.$queryRawUnsafe<PaymentCharts["months"]>(
        `${PAYMENTS_SQL} SELECT to_char(m, 'YYYY-MM') AS "month", COALESCE(SUM(d."amount"), 0)::float AS "amount", COUNT(d."id")::int AS "count"
           FROM generate_series(${thisMonth} - interval '5 months', ${thisMonth}, interval '1 month') m
           LEFT JOIN d ON d."state" = 'PAID' AND to_char(${inPH('d."paidAt"')}, 'YYYY-MM') = to_char(m, 'YYYY-MM')
          GROUP BY m ORDER BY m`,
      ),
      // A rejected proof leaves its bill owed: due, or overdue once its day has passed.
      prisma.$queryRawUnsafe<PaymentCharts["status"]>(
        `${PAYMENTS_SQL} SELECT CASE WHEN ${UNPAID.OVERDUE} THEN 'OVERDUE' WHEN "state" = 'REJECTED' THEN 'DUE' ELSE "state" END AS "key",
                SUM("amount")::float AS "amount", COUNT(*)::int AS "count"
           FROM d WHERE "state" <> 'VOID' AND to_char(${inPH('"dueDate"')}, 'YYYY-MM') = to_char(${thisMonth}, 'YYYY-MM') GROUP BY 1`,
      ),
      prisma.$queryRawUnsafe<PaymentCharts["owing"]>(
        `${PAYMENTS_SQL} SELECT COALESCE(NULLIF("shopName", ''), 'New shop') AS "shopName", COALESCE(string_agg(DISTINCT "unitId", ', ') FILTER (WHERE "unitId" NOT ILIKE 'PENDING%'), '') AS "units",
                SUM("amount")::float AS "amount", COUNT(*)::int AS "count", (COUNT(*) FILTER (WHERE ${UNPAID.OVERDUE}))::int AS "overdue"
           FROM d WHERE ${UNPAID.ALL} GROUP BY 1 ORDER BY SUM("amount") DESC, 1 LIMIT ${MOST_OWING}`,
      ),
    ]);
    const data: PaymentCharts = {
      months,
      status: (["PAID", "VERIFYING", "DUE", "OVERDUE"] as const).map((key) => bills.find((b) => b.key === key) ?? { key, amount: 0, count: 0 }),
      owing,
    };
    return { success: true as const, data };
  } catch (error) {
    console.error("[PAYMENT_CHARTS_ERROR]:", error);
    return { success: false as const, error: "Couldn't load the payment charts." };
  }
}

/** The start of a real "YYYY-MM-DD" day, or null (Nov 31 would silently become the next one). */
function realDay(value: unknown) {
  const date = String(value ?? "");
  const start = /^\d{4}-\d{2}-\d{2}$/.test(date) ? phDayStart(date) : null;
  return start && !Number.isNaN(start.getTime()) && toPHDateInput(start) === date ? { date, start } : null;
}

/**
 * Who paid and who didn't: every bill due between two Philippine days, plus
 * rent falling due on a lease that has no bill yet.
 */
export async function getPeriodReportAction(input: { from: string; to: string }) {
  try {
    await requireStaffAny(...PAYMENT_STAFF);
    const from = realDay(input?.from);
    const to = realDay(input?.to);
    if (!from || !to) return { success: false as const, error: "Choose both dates." };
    if (to.start < from.start) return { success: false as const, error: "The last day is before the first day." };
    if (to.start.getTime() - from.start.getTime() > 366 * 86400000) {
      return { success: false as const, error: "Choose a year or less." };
    }
    const report = await buildPeriodReport(from, to);
    return { success: true as const, data: report };
  } catch (error) {
    console.error("[PERIOD_REPORT_ERROR]:", error);
    return { success: false as const, error: "Couldn't load the report." };
  }
}

/** Every payment received on one Philippine day, and any voided that day. */
export async function getCollectionReportAction(input: { date: string }) {
  try {
    await requireStaffAny(...PAYMENT_STAFF);
    const date = String(input?.date ?? "");
    const start = /^\d{4}-\d{2}-\d{2}$/.test(date) ? phDayStart(date) : null;
    // A day that doesn't exist (Nov 31) would silently become the next one.
    if (!start || Number.isNaN(start.getTime()) || toPHDateInput(start) !== date) {
      return { success: false as const, error: "Choose a date." };
    }
    const [rows, voided] = await Promise.all([
      prisma.$queryRawUnsafe<RawPayment[]>(
        `${PAYMENTS_SQL} SELECT * FROM d WHERE "state" = 'PAID' AND ${inPH('"paidAt"')}::date = $1::date ORDER BY "shopName", "invoiceNumber"`,
        date,
      ),
      prisma.paymentLog.findMany({
        where: { action: "VOIDED", createdAt: { gte: start, lt: new Date(start.getTime() + 86400000) } },
        orderBy: { createdAt: "asc" },
      }),
    ]);
    const data: CollectionReport = {
      date,
      rows: rows.map((r) => ({
        id: r.id,
        invoiceNumber: r.invoiceNumber,
        month: r.month,
        amount: r.amount,
        method: r.method,
        referenceNo: r.referenceNo,
        acceptedBy: r.acceptedBy,
        shopName: r.shopName || "New shop",
        unitId: r.unitId,
      })),
      voided: voided.map((v) => ({
        id: v.id,
        invoiceNumber: v.invoiceNumber,
        shopName: v.shopName || "Removed tenant",
        amount: v.amount,
        method: v.method,
        referenceNo: v.referenceNo,
        reason: v.reason,
        actorName: v.actorName,
      })),
    };
    return { success: true as const, data };
  } catch (error) {
    console.error("[COLLECTION_REPORT_ERROR]:", error);
    return { success: false as const, error: "Couldn't load the collection report." };
  }
}

/** Admin: one page of every tenant's invoices, newest first. */
export async function getPaymentHistoryAction(input: { search?: string; status?: string; month?: string; page?: number } = {}) {
  try {
    await requireStaffAny(...PAYMENT_STAFF);
    const params: unknown[] = [];
    const param = (value: unknown) => `$${params.push(value)}`;
    const conditions: string[] = [];
    const search = likeText(input.search);
    if (search) {
      const like = param(`%${search}%`);
      conditions.push(`("shopName" ILIKE ${like} OR "invoiceNumber" ILIKE ${like} OR "unitId" ILIKE ${like} OR "referenceNo" ILIKE ${like})`);
    }
    if (input.status && input.status !== "ALL") conditions.push(`"state" = ${param(String(input.status))}`);
    if (/^\d{4}-\d{2}$/.test(input.month ?? "")) conditions.push(`${MONTH_SQL} = ${param(input.month)}`);
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const [[matching], months] = await Promise.all([
      prisma.$queryRawUnsafe<{ total: number; amount: number }[]>(
        // Cancelled bills only add up when they are what is being listed.
        `${PAYMENTS_SQL} SELECT COUNT(*)::int AS "total",
           COALESCE(SUM("amount")${input.status === "VOID" ? "" : ` FILTER (WHERE "state" <> 'VOID')`}, 0)::float AS "amount" FROM d ${where}`,
        ...params,
      ),
      prisma.$queryRawUnsafe<{ month: string; count: number }[]>(
        `${PAYMENTS_SQL} SELECT ${MONTH_SQL} AS "month", COUNT(*)::int AS "count" FROM d GROUP BY 1 ORDER BY 1 DESC`,
      ),
    ]);
    const page = clampPage(input.page, matching.total);
    const rows = await prisma.$queryRawUnsafe<RawPayment[]>(
      `${PAYMENTS_SQL} SELECT * FROM d ${where} ORDER BY "date" DESC, "id" DESC LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`,
      ...params,
    );
    return {
      success: true as const,
      data: {
        rows: rows.map(toRecord),
        total: matching.total,
        amount: matching.amount,
        page,
        all: months.reduce((sum, m) => sum + m.count, 0),
        months: months.map((m) => m.month),
      },
    };
  } catch (error) {
    console.error("[PAYMENT_HISTORY_ERROR]:", error);
    return { success: false as const, error: "Couldn't load the payment history." };
  }
}

/** What Payment history shows about one bill beyond its row. */
export type PaymentDetails = {
  periodStart: string | null;
  periodEnd: string | null;
  lines: InvoiceLine[];
  /** What was done to this bill, newest first. */
  log: PaymentLogEntry[];
};

/** Admin: the charges and history of one bill. */
export async function getPaymentDetailsAction(invoiceId: string) {
  try {
    await requireStaffAny(...PAYMENT_STAFF);
    const id = String(invoiceId ?? "");
    const [bill, log] = await Promise.all([
      prisma.invoice.findUnique({ where: { id }, select: { periodStart: true, periodEnd: true, lineItems: true } }),
      prisma.paymentLog.findMany({ where: { invoiceId: id }, orderBy: { createdAt: "desc" }, take: 100 }),
    ]);
    if (!bill) return { success: false as const, error: "This bill no longer exists." };
    const data: PaymentDetails = {
      periodStart: bill.periodStart?.toISOString() ?? null,
      periodEnd: bill.periodEnd?.toISOString() ?? null,
      lines: Array.isArray(bill.lineItems) ? (bill.lineItems as InvoiceLine[]) : [],
      log: log.map(toLogEntry),
    };
    return { success: true as const, data };
  } catch (error) {
    console.error("[PAYMENT_DETAILS_ERROR]:", error);
    return { success: false as const, error: "Couldn't load the details of this bill." };
  }
}

/** Tenant: their own schedule, for the unit they are looking at. */
export async function getMyPaymentScheduleAction(userId?: string) {
  try {
    if (!userId) return { success: false as const, error: "Please sign in again." };
    await requireStore(userId, { sections: ["payments"], staff: PAYMENT_STAFF });
    const tenant = await prisma.tenant.findUnique({ where: { userId }, select: { id: true, shopName: true, unitId: true } });
    if (!tenant) return { success: false as const, error: "Tenant record not found." };
    const rows = await prisma.$queryRawUnsafe<Row[]>(`${ROW_SQL} WHERE "tenantId" = $1`, tenant.id);
    const { bills, lease } = await billsInWorkspace(tenant.id, rows);
    const shopName = lease ? (await shopNames(tenant.id))(lease.shopId) : tenant.shopName;
    return {
      success: true as const,
      data: { shopName: shopName || "New shop", unitId: lease?.unitId ?? tenant.unitId, entries: toEntries(bills, systemNow()) },
    };
  } catch (error) {
    console.error("[MY_PAYMENT_SCHEDULE_ERROR]:", error);
    return { success: false as const, error: "Couldn't load your payment schedule." };
  }
}
