/**
 * Server only: the payments query, and the collection report by due date that
 * Tenant Monitoring and the dashboard analytics both read. Nothing here checks
 * who is asking, so callers must do that first.
 */
import { prisma } from "@srmall/database";
import type { PaymentRecord } from "@/app/actions/payment-schedule";
import { NON_PAYMENT_END } from "@/lib/leasing";
import type { PeriodReport, PeriodRow } from "@/lib/period-report";
import { phDayEnd } from "@/lib/ph-date";
import { sameDay } from "@/lib/rent-bills";
import { sqlNow } from "@/lib/clock";

// Dates are stored in UTC; days and months are read in the Philippines.
export const inPH = (column: string) => `((${column} AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Manila')`;

// Every invoice with the shop and unit it belongs to. "date" is the day it was
// paid, or the due day while unpaid. Older paid invoices have no paidAt, so
// their last update stands in for it.
export const PAYMENTS_SQL = `
  WITH p AS (
    SELECT i."id", i."invoiceNumber", i."month", i."amount"::float AS "amount", i."dueDate",
      i."paymentMethod" AS "method", i."referenceNo", i."depositSlipUrl" AS "slipUrl",
      (i."leaseId" IS NOT NULL AND i."periodStart" IS NOT NULL) AS "rentBill",
      i."description", i."leaseId", i."periodStart", i."periodEnd", i."updatedAt" AS "changedAt",
      CASE WHEN i."status" = 'PAID' THEN (
        SELECT g."actorName" FROM "PaymentLog" g
         WHERE g."invoiceId" = i."id" AND g."action" IN ('RECORDED', 'SLIP_APPROVED')
         ORDER BY g."createdAt" DESC LIMIT 1
      ) END AS "acceptedBy",
      CASE
        WHEN i."status" IN ('PAID', 'VOID', 'REJECTED') THEN i."status"
        WHEN i."status" = 'REVIEWING' THEN 'VERIFYING'
        WHEN i."status" = 'OVERDUE' OR ${inPH('i."dueDate"')}::date < (${sqlNow()} AT TIME ZONE 'Asia/Manila')::date THEN 'OVERDUE'
        ELSE 'DUE'
      END AS "state",
      CASE WHEN i."status" = 'PAID' THEN COALESCE(i."paidAt", i."updatedAt") END AS "paidAt",
      CASE WHEN NULLIF(u."shopName", '') IS NULL THEN t."shopName" ELSE u."shopName" END AS "shopName",
      CASE WHEN u."id" IS NULL THEN t."logoUrl" ELSE u."logoUrl" END AS "logoUrl",
      COALESCE(i."unitId", l."unitId", NULLIF(NULLIF(t."unitId", 'UNASSIGNED'), 'PENDING_ASSIGNMENT')) AS "unitId"
    FROM "Invoice" i
    JOIN "Tenant" t ON t."id" = i."tenantId"
    LEFT JOIN "Lease" l ON l."id" = i."leaseId"
    LEFT JOIN "UnitShop" u ON u."id" = l."shopId"
  ), d AS (SELECT p.*, COALESCE(p."paidAt", p."dueDate") AS "date" FROM p)`;

export type RawPayment = Omit<PaymentRecord, "dueDate" | "paidAt" | "periodStart" | "periodEnd"> & {
  dueDate: Date;
  paidAt: Date | null;
  periodStart: Date | null;
  periodEnd: Date | null;
};

/** A calendar day in the Philippines and the moment it starts. */
type Day = { date: string; start: Date };

/**
 * Who paid and who didn't: every bill due between two Philippine days, plus
 * rent falling due on a lease that has no bill yet.
 */
export async function buildPeriodReport(from: Day, to: Day): Promise<PeriodReport> {
  const end = phDayEnd(to.date);

  const [bills, leases] = await Promise.all([
    prisma.$queryRawUnsafe<RawPayment[]>(
      `${PAYMENTS_SQL} SELECT * FROM d WHERE "state" <> 'VOID' AND ${inPH('"dueDate"')}::date BETWEEN $1::date AND $2::date`,
      from.date,
      to.date,
    ),
    prisma.lease.findMany({
      where: { OR: [{ status: "ACTIVE" }, { status: "ENDED", endReason: NON_PAYMENT_END, endDate: { gte: from.start, lte: end } }] },
      select: {
        id: true,
        unitId: true,
        status: true,
        endDate: true,
        monthlyRent: true,
        tenant: { select: { shopName: true } },
        shop: { select: { shopName: true } },
        invoices: { where: { status: { not: "VOID" }, periodStart: { not: null } }, select: { periodStart: true } },
        rentDrafts: { select: { periodStart: true, amount: true } },
      },
    }),
  ]);

  const rows: PeriodRow[] = bills.map((r) => ({
    id: r.id,
    shopName: r.shopName || "New shop",
    unitId: r.unitId,
    rent: r.rentBill,
    invoiceNumber: r.invoiceNumber,
    amount: r.amount,
    dueDate: new Date(r.dueDate).toISOString(),
    state: r.state as PeriodRow["state"],
    paidAt: r.paidAt ? new Date(r.paidAt).toISOString() : null,
    method: r.method,
    leaseEnded: false,
  }));
  const report: PeriodReport = { from: from.date, to: to.date, rows, notDue: [] };
  // Units whose rent already appears as a bill.
  const billed = new Set(bills.filter((r) => r.rentBill).map((r) => r.unitId));

  for (const l of leases) {
    const shopName = l.shop?.shopName || l.tenant.shopName || "New shop";
    const dueInRange = l.endDate >= from.start && l.endDate <= end;
    if (!dueInRange) {
      if (l.status === "ACTIVE" && !billed.has(l.unitId)) {
        report.notDue.push({ id: l.id, shopName, unitId: l.unitId, paidThrough: l.endDate.toISOString() });
      }
      continue;
    }
    // A bill for this due date stands for it (listed above when it is in range).
    if (l.invoices.some((i) => sameDay(i.periodStart!, l.endDate))) continue;
    const draft = l.rentDrafts.find((d) => sameDay(d.periodStart, l.endDate));
    rows.push({
      id: l.id,
      shopName,
      unitId: l.unitId,
      rent: true,
      invoiceNumber: null,
      amount: draft?.amount ?? l.monthlyRent,
      dueDate: l.endDate.toISOString(),
      state: "NO_BILL",
      paidAt: null,
      method: null,
      leaseEnded: l.status === "ENDED",
    });
  }
  report.notDue.sort((a, b) => a.paidThrough.localeCompare(b.paidThrough));
  return report;
}
