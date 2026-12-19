/**
 * A contract's payment schedule: one row for each month of the contract, matched
 * to the rent bill that covers it. Worked out from the records each time, so
 * nothing extra is saved. Safe to import from client and server code.
 */
import type { ScheduleEntry, ScheduleStatus } from "@/app/actions/payment-schedule";
import { addDays, addMonths, daysUntil, invoiceStatus, peso } from "@/lib/leasing";
import { formatPHDate } from "@/lib/ph-date";
import { monthsCovered } from "@/lib/rent-bills";
import { systemNow } from "@/lib/clock";

/**
 * UPCOMING: a month with no bill yet. COVERED: the lease is paid through it, but
 * there is no bill for it.
 */
export type TimelineStatus = ScheduleStatus | "UPCOMING" | "COVERED";

export type TimelineEntry = Omit<ScheduleEntry, "status"> & {
  status: TimelineStatus;
  /** Something the reader should know about this row. */
  note?: string | null;
  /** What `month` is called when the row is opened. */
  monthName?: string;
};

export type ScheduleBill = {
  id: string;
  invoiceNumber: string;
  month: string;
  amount: number;
  status: string;
  dueDate: Date | string;
  paidAt: Date | string | null;
  updatedAt: Date | string;
  referenceNo: string | null;
  periodStart: Date | string | null;
  periodEnd: Date | string | null;
};

const iso = (date: Date | string) => new Date(date).toISOString();
/** `a` is on an earlier Philippine day than `b`. */
const before = (a: Date | string, b: Date | string) => daysUntil(a, new Date(b)) < 0;
const sameDay = (a: Date | string, b: Date | string) => daysUntil(a, new Date(b)) === 0;

function billStatus(bill: ScheduleBill, now: Date): ScheduleStatus {
  if (bill.status === "PAID") return "PAID";
  if (bill.status === "REVIEWING") return "VERIFYING";
  if (bill.status === "REJECTED") return "REJECTED";
  return invoiceStatus(bill.status, bill.dueDate, now) === "OVERDUE" ? "OVERDUE" : "DUE";
}

/** Older paid bills predate paidAt; their last update is the best record. */
const paidOn = (bill: ScheduleBill) => (bill.status === "PAID" ? iso(bill.paidAt || bill.updatedAt) : null);

/** Which of two bills for the same month to show. */
const RANK: Record<string, number> = { PAID: 0, REVIEWING: 1, REJECTED: 2 };

export const isSettled = (status: TimelineStatus) => status === "PAID" || status === "COVERED";

export function contractSchedule({
  contract,
  lease,
  bills,
  now = systemNow(),
}: {
  contract: { startDate: Date | string; endDate: Date | string; months: number; monthlyRent: number; cancelled: boolean };
  lease: { active: boolean; paidThrough: Date | string };
  /** This lease's bills, and the tenant's bills of the unit with no lease. */
  bills: ScheduleBill[];
  now?: Date;
}) {
  const live = bills.filter((b) => b.status !== "VOID");
  const rentBills = live
    .filter((b) => b.periodStart && b.periodEnd)
    .sort((a, b) => (RANK[a.status] ?? 3) - (RANK[b.status] ?? 3));
  const used = new Set<string>();
  const entries: TimelineEntry[] = [];
  const starts: Date[] = [];

  for (let i = 0; i < contract.months; i++) {
    const from = addMonths(contract.startDate, i);
    const to = addMonths(contract.startDate, i + 1);
    starts.push(from);
    const base = {
      id: `month-${i + 1}`,
      month: `${formatPHDate(from)} to ${formatPHDate(addDays(to, -1))}`,
      monthName: "Covers",
      dueDate: iso(from),
      index: i + 1,
      total: contract.months,
    };
    const bill = rentBills.find((b) => !before(from, b.periodStart!) && before(from, b.periodEnd!));

    if (bill) {
      const months = monthsCovered(bill.periodStart!, bill.periodEnd!);
      // A bill for several months is shared between them; the first takes any odd centavos.
      const cents = Math.round(bill.amount * 100);
      const share = Math.floor(cents / months);
      const amount = (used.has(bill.id) ? share : cents - share * (months - 1)) / 100;
      used.add(bill.id);
      entries.push({
        ...base,
        invoiceNumber: bill.invoiceNumber,
        amount,
        status: billStatus(bill, now),
        paidAt: paidOn(bill),
        referenceNo: bill.referenceNo,
        note: months > 1 ? `Part of one bill of ${peso(bill.amount)} for ${months} months.` : null,
      });
      continue;
    }

    const covered = !before(lease.paidThrough, to);
    // A cancelled contract lists only its bills; an ended lease owes no new months.
    if (contract.cancelled || (!covered && !lease.active)) continue;
    const started = !before(now, from);
    entries.push({
      ...base,
      invoiceNumber: "",
      amount: contract.monthlyRent,
      status: covered ? "COVERED" : !started ? "UPCOMING" : sameDay(from, now) ? "DUE" : "OVERDUE",
      paidAt: null,
      referenceNo: null,
      note: covered
        ? "The lease is paid through this month, but there is no bill for it."
        : started
          ? "No bill has been sent for this month yet."
          : null,
    });
  }

  // Bills of this contract's time that are not one of its months.
  const others = live
    .filter((b) => {
      const day = b.periodStart ?? b.dueDate;
      return !used.has(b.id) && !before(day, contract.startDate) && before(day, contract.endDate);
    })
    .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());
  const otherEntries: TimelineEntry[] = others.map((b, i) => ({
    id: b.id,
    invoiceNumber: b.invoiceNumber,
    month: b.month,
    amount: b.amount,
    status: billStatus(b, now),
    dueDate: iso(b.dueDate),
    paidAt: paidOn(b),
    referenceNo: b.referenceNo,
    index: i + 1,
    total: others.length,
  }));

  // Rent paid through a day inside the contract that no month starts on.
  const offDay =
    lease.active &&
    !contract.cancelled &&
    before(contract.startDate, lease.paidThrough) &&
    before(lease.paidThrough, contract.endDate) &&
    !starts.some((s) => sameDay(s, lease.paidThrough));

  const next = entries.find((e) => !isSettled(e.status) && e.status !== "VERIFYING") ?? null;

  return {
    entries,
    others: otherEntries,
    /** Bills shown on this page, for its history. */
    billIds: [...used, ...others.map((b) => b.id)],
    paidMonths: entries.filter((e) => isSettled(e.status)).length,
    next: next ? { date: next.dueDate, amount: next.amount, status: next.status } : null,
    offDay,
  };
}
