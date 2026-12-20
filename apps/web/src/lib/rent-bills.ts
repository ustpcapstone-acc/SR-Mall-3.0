/**
 * Monthly rent bills. A rent bill is an invoice that covers a period of one
 * lease; paying it moves the lease's "paid through" date to the end of that
 * period. Safe to import from client and server code.
 */
import { addMonths, daysUntil, renewalStage, type LeaseSettingsData } from "@/lib/leasing";
import { phDayStart, toPHDateInput } from "@/lib/ph-date";
import { systemNow } from "@/lib/clock";

/** Bills still waiting for money (a slip being checked counts). */
export const OPEN_BILL = ["PENDING", "OVERDUE", "REJECTED", "REVIEWING"];

export type BillPeriod = {
  leaseId?: string | null;
  periodStart?: Date | string | null;
  periodEnd?: Date | string | null;
};

export const isRentBill = <B extends BillPeriod>(b: B): b is B & { leaseId: string; periodStart: Date | string; periodEnd: Date | string } =>
  Boolean(b.leaseId && b.periodStart && b.periodEnd);

/**
 * Rent is past due and no bill was sent for it yet, so the bills alone would
 * call this lease paid.
 */
export function rentLateWithoutBill(
  lease: { id: string; endDate: Date | string },
  bills: (BillPeriod & { status: string })[],
  now: Date = systemNow(),
) {
  return daysUntil(lease.endDate, now) < 0 && !bills.some((b) => b.leaseId === lease.id && isRentBill(b) && OPEN_BILL.includes(b.status));
}

/** The same Philippine calendar day. */
export const sameDay = (a: Date | string, b: Date | string) => daysUntil(a, new Date(b)) === 0;

/** How many months a bill period spans (at least 1). */
export function monthsCovered(start: Date | string, end: Date | string) {
  let months = 1;
  while (months < 60 && daysUntil(addMonths(start, months), new Date(end)) < 0) months++;
  return months;
}

/**
 * The new paid-through date after paying `months`. An unpaid bill for the coming
 * period is settled first, and extra months are counted from the end of it.
 */
export function paidThroughAfter(endDate: Date | string, months: number, open?: { months: number; periodEnd: Date | string } | null) {
  if (!open) return addMonths(endDate, months);
  const rest = months - open.months;
  return rest > 0 ? addMonths(open.periodEnd, rest) : new Date(open.periodEnd);
}

/** What staff type to correct a lease. */
export type LeaseEdit = { paidThrough: string; monthlyRent: number; reason: string };

/** The furthest ahead a lease can be marked as paid, in months. */
const FURTHEST = 120;

/**
 * A staff correction to a lease, checked. A paid-through date cannot move while
 * a bill for the current date is unpaid: that bill would no longer fit the lease.
 */
export function checkLeaseEdit(
  lease: { startDate: Date; endDate: Date; monthlyRent: number },
  form: LeaseEdit,
  openBill: string | null,
  now: Date = systemNow(),
): string | { endDate: Date; monthlyRent: number; reason: string; dateChanged: boolean } {
  const reason = String(form?.reason ?? "").trim().slice(0, 500);
  const monthlyRent = Math.round(Number(form?.monthlyRent) * 100) / 100;
  if (!Number.isFinite(monthlyRent) || monthlyRent <= 0 || monthlyRent > CHARGE_LIMITS.amount) return "Enter the monthly rent.";
  const typed = String(form?.paidThrough ?? "");
  const day = /^\d{4}-\d{2}-\d{2}$/.test(typed) ? phDayStart(typed) : null;
  if (!day || Number.isNaN(day.getTime()) || toPHDateInput(day) !== typed) return "Enter the paid-through date.";
  const dateChanged = typed !== toPHDateInput(lease.endDate);
  if (!dateChanged && monthlyRent === lease.monthlyRent) return "Nothing has changed.";
  if (dateChanged) {
    if (typed < toPHDateInput(lease.startDate)) return "The paid-through date can't be before the lease started.";
    if (day > addMonths(now, FURTHEST)) return "That date is more than 10 years ahead. Check the year.";
    if (openBill) return `Bill ${openBill} is still unpaid for the current date. Cancel it or approve its payment on Tenant Monitoring first.`;
  }
  if (reason.length < 3) return "Write why you are changing it.";
  // An unchanged date keeps its exact saved time.
  return { endDate: dateChanged ? day : lease.endDate, monthlyRent, reason, dateChanged };
}

export type ExtraCharge = { description: string; amount: number };

export const CHARGE_LIMITS = { rows: 10, description: 80, amount: 10_000_000 };

/** Charges added to a rent bill, checked; or what is wrong with them. */
export function checkCharges(input: ExtraCharge[] | undefined): ExtraCharge[] | string {
  const rows = Array.isArray(input) ? input : [];
  if (rows.length > CHARGE_LIMITS.rows) return `Add at most ${CHARGE_LIMITS.rows} charges.`;
  const out: ExtraCharge[] = [];
  for (const row of rows) {
    const description = String(row?.description ?? "").trim().slice(0, CHARGE_LIMITS.description);
    const amount = Math.round(Number(row?.amount) * 100) / 100;
    if (!description) return "Name each charge.";
    if (!Number.isFinite(amount) || amount <= 0 || amount > CHARGE_LIMITS.amount) return `Enter an amount for "${description}".`;
    out.push({ description, amount });
  }
  return out;
}

/** Rent plus charges, added in centavos. */
export const billTotal = (rent: number, charges: { amount: number }[]) =>
  charges.reduce((sum, c) => sum + Math.round((Number(c.amount) || 0) * 100), Math.round(rent * 100)) / 100;

// ─── Rent paid ahead online ─────────────────────────────────────────────────
// The tenant chooses how many months, pays, and sends the proof. Only then is
// the rent bill made, already waiting to be checked like any other proof.

export const ADVANCE_MONTHS = [1, 3, 6, 12] as const;

/** A lease already paid further ahead than this can't be added to online. */
export const ADVANCE_AHEAD_MONTHS = 24;

const ADVANCE_LABEL = "Advance payment";

export const advanceDescription = (unitId: string, months: number) =>
  `${ADVANCE_LABEL}, Unit ${unitId}, ${months} month${months === 1 ? "" : "s"}`;

/** A bill the tenant made by paying ahead, so they may also cancel it. */
export const isAdvanceBill = (b: BillPeriod & { description?: string | null }) =>
  isRentBill(b) && !!b.description?.startsWith(`${ADVANCE_LABEL}, `);

type PayableLease = {
  endDate: Date | string;
  monthlyRent: number;
  /** The day after the last day the contract covers, when there is a contract. */
  contractEnd?: Date | string | null;
};

/**
 * The month choices that stay inside the contract. One month at a time can
 * always be paid, with or without a newer contract, as in the mall office.
 */
export function advanceChoices(lease: PayableLease) {
  const { endDate, contractEnd } = lease;
  return ADVANCE_MONTHS.filter(
    (months) => months === 1 || !contractEnd || daysUntil(addMonths(endDate, months), new Date(contractEnd)) <= 0,
  );
}

/** Why a lease can't be paid ahead right now; null when it can. */
export function advanceBlocker(
  lease: PayableLease & { status: string },
  hasOpenRentBill: boolean,
  settings: LeaseSettingsData,
  now: Date = systemNow(),
): string | null {
  if (lease.status !== "ACTIVE") return "This lease has ended.";
  if (hasOpenRentBill) return "A rent bill for this space is still open. Pay it, or wait for your proof to be checked.";
  if (!(lease.monthlyRent > 0)) return "This space has no monthly rent set. Ask the mall office.";
  if (renewalStage(lease.endDate, settings, now) === "OVERDUE") return "The grace period has ended. Contact the mall office.";
  if (daysUntil(lease.endDate, addMonths(now, ADVANCE_AHEAD_MONTHS)) > 0) {
    return `Your rent is already paid more than ${ADVANCE_AHEAD_MONTHS} months ahead.`;
  }
  return null;
}

/** What paying `months` ahead costs and covers; null for a number not offered. */
export function advanceQuote(lease: PayableLease, months: number) {
  if (!(advanceChoices(lease) as readonly number[]).includes(months)) return null;
  return {
    periodStart: new Date(lease.endDate),
    /** The new paid-through date. */
    periodEnd: addMonths(lease.endDate, months),
    amount: (Math.round(lease.monthlyRent * 100) * months) / 100,
  };
}
