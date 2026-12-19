/**
 * The advance payment simulator: what paying some months of rent ahead would do
 * to a lease, worked out without saving anything. The rules follow what staff
 * can record (recordRenewalAction) and what a tenant can pay online (lib/rent-bills).
 * Safe to import from client and server code.
 */
import { MAX_MONTHS, addDays, addMonths, daysUntil, peso, renewalStage, type LeaseSettingsData, type RenewalStage } from "@/lib/leasing";
import { advanceBlocker, advanceChoices, monthsCovered, paidThroughAfter } from "@/lib/rent-bills";
import { formatPHDate } from "@/lib/ph-date";
import { systemNow } from "@/lib/clock";

export type SimAdvance = {
  invoiceNumber: string;
  months: number;
  amount: number;
  /** PAID, REVIEWING or an unpaid status. */
  status: string;
  periodStart: string;
  periodEnd: string;
  paidAt: string | null;
  method: string | null;
  /** The tenant paid it online ahead of time. */
  byTenant: boolean;
};

export type SimOpenBill = { invoiceNumber: string; amount: number; status: string; periodStart: string; periodEnd: string };

export type SimLease = {
  id: string;
  tenantId: string;
  shopName: string;
  unitId: string;
  monthlyRent: number;
  /** The day rent is paid through (the next due day). */
  paidThrough: string;
  /** The day after the last day the contracts cover; null without one. */
  contractEnd: string | null;
  contractNumber: string | null;
  /** An unpaid bill for the coming period. */
  openBill: SimOpenBill | null;
  /** Any unpaid bill of this space. */
  hasOpenBill: boolean;
  /** Bills for several months, newest first. */
  advances: SimAdvance[];
};

/** How many whole months from `now` the date is, 0 when it is not ahead. */
export function monthsAhead(paidThrough: Date | string, now: Date = systemNow()) {
  let months = 0;
  while (months < MAX_MONTHS && daysUntil(addMonths(now, months + 1), new Date(paidThrough)) <= 0) months++;
  return months;
}

export type Simulation = {
  /** The months typed are a whole number the system accepts. */
  valid: boolean;
  months: number;
  /** Why staff could not record this, in the words the system would use; else null. */
  blocked: string | null;
  /** What to receive: the open bill, if any, and then the extra months. */
  amount: number;
  /** What the open bill takes of it, 0 without one. */
  openAmount: number;
  extraMonths: number;
  extraAmount: number;
  paidThrough: Date;
  newPaidThrough: Date;
  /** First and last day the payment covers beyond today's paid-through day. */
  coversFrom: Date;
  coversTo: Date;
  /** One row for each month added. */
  rows: { index: number; from: Date; to: Date; note: string | null }[];
  stage: RenewalStage;
  aheadNow: number;
  aheadAfter: number;
  /** The day the next rent bill would be prepared. */
  nextBillOn: Date;
  /** What the tenant could pay online right now. */
  online: { choices: number[]; blocker: string | null };
};

export function simulateAdvance(lease: SimLease, monthsInput: number, settings: LeaseSettingsData, now: Date = systemNow()): Simulation {
  const months = Math.floor(Number(monthsInput));
  const paidThrough = new Date(lease.paidThrough);
  const open = lease.openBill;
  const covered = open ? monthsCovered(open.periodStart, open.periodEnd) : 0;
  const valid = Number.isInteger(months) && months >= 1 && months <= MAX_MONTHS;
  const used = valid ? months : 1;
  const rest = open ? used - covered : used;

  const newPaidThrough = paidThroughAfter(paidThrough, used, open ? { months: covered, periodEnd: open.periodEnd } : null);
  const openAmount = open ? open.amount : 0;
  const extraMonths = Math.max(rest, 0);
  const extraAmount = Math.round(lease.monthlyRent * 100 * extraMonths) / 100;
  const amount = Math.round((openAmount + extraAmount) * 100) / 100;

  let blocked: string | null = null;
  if (!valid) {
    blocked = `Months must be 1 to ${MAX_MONTHS}.`;
  } else if (open?.status === "REVIEWING") {
    blocked = `A deposit slip is waiting for bill ${open.invoiceNumber}. Approve or reject it on Payments first.`;
  } else if (open && rest < 0) {
    blocked = `There is an open bill ${open.invoiceNumber}, ${peso(open.amount)} for ${covered} month${covered === 1 ? "" : "s"}. Record at least ${covered} months.`;
  } else if (lease.contractEnd && used > 1 && daysUntil(newPaidThrough, new Date(lease.contractEnd)) > 0) {
    blocked = `This goes past the contract, which covers up to ${formatPHDate(addDays(lease.contractEnd, -1))}. Make the new contract first, or record 1 month at a time.`;
  }

  const rows = Array.from({ length: Math.max(used, open ? covered : 0) }, (_, i) => ({
    index: i + 1,
    from: addMonths(paidThrough, i),
    to: addDays(addMonths(paidThrough, i + 1), -1),
    note: open && i < covered ? `Paid by the open bill ${open.invoiceNumber}` : null,
  }));

  const asked = { status: "ACTIVE", endDate: paidThrough, monthlyRent: lease.monthlyRent, contractEnd: lease.contractEnd };
  return {
    valid,
    months: used,
    blocked,
    amount,
    openAmount,
    extraMonths,
    extraAmount,
    paidThrough,
    newPaidThrough,
    coversFrom: paidThrough,
    coversTo: addDays(newPaidThrough, -1),
    rows,
    stage: renewalStage(paidThrough, settings, now),
    aheadNow: monthsAhead(paidThrough, now),
    aheadAfter: monthsAhead(newPaidThrough, now),
    nextBillOn: addDays(newPaidThrough, -settings.billDaysBefore),
    online: { choices: advanceChoices(asked, now), blocker: advanceBlocker(asked, lease.hasOpenBill, settings, now) },
  };
}
