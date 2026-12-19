/**
 * Collection report by due date: for the rent and bills due between two days,
 * who has paid and who has not. Safe to import from client and server code.
 */
import { sumAmounts, toCsv } from "@/lib/collections";
import { daysUntil } from "@/lib/leasing";
import { formatPHDate, toPHDateInput } from "@/lib/ph-date";
import { systemNow } from "@/lib/clock";

/** NO_BILL: rent falls due on a lease but no bill was sent for it. */
export type PeriodState = "PAID" | "VERIFYING" | "OVERDUE" | "REJECTED" | "DUE" | "NO_BILL";

export type PeriodRow = {
  id: string;
  shopName: string;
  unitId: string | null;
  rent: boolean;
  invoiceNumber: string | null;
  amount: number;
  dueDate: string;
  state: PeriodState;
  paidAt: string | null;
  method: string | null;
  /** The lease was ended because this rent was never paid. */
  leaseEnded: boolean;
};

/** An active lease with nothing due in the dates. */
export type NotDueRow = { id: string; shopName: string; unitId: string; paidThrough: string };

export type PeriodReport = {
  /** "YYYY-MM-DD", Philippine calendar days, both included. */
  from: string;
  to: string;
  rows: PeriodRow[];
  notDue: NotDueRow[];
};

/** How many days a "YYYY-MM" month has. */
export function daysInMonth(month: string) {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m, 0)).getUTCDate();
}

/**
 * Two days of one month as dates. `to` null means the last day. Days past the
 * end of a shorter month stop at its last day.
 */
export function dayRange(month: string, from: number, to: number | null) {
  const last = daysInMonth(month);
  const first = Math.min(from, last);
  const end = Math.max(first, Math.min(to ?? last, last));
  const day = (n: number) => `${month}-${String(n).padStart(2, "0")}`;
  return { from: day(first), to: day(end) };
}

/** The months to pick from, oldest first: two years back to one year ahead. */
export function monthChoices(current: string) {
  const [year, m] = current.split("-").map(Number);
  return Object.fromEntries(
    Array.from({ length: 37 }, (_, i) => {
      const date = new Date(Date.UTC(year, m - 1 + i - 24, 1));
      return [date.toISOString().slice(0, 7), date.toLocaleDateString("en-PH", { timeZone: "UTC", month: "long", year: "numeric" })];
    }),
  );
}

export const isPaid = (r: PeriodRow) => r.state === "PAID";
/** Unpaid and the due day has passed. */
export const isPastDue = (r: PeriodRow, now: Date = systemNow()) =>
  !isPaid(r) && r.state !== "VERIFYING" && daysUntil(r.dueDate, now) < 0;

/** How a row reads, e.g. "Paid Nov 20, 2026, 5 days late". */
export function periodStatus(r: PeriodRow, now: Date = systemNow()) {
  if (r.state === "PAID") {
    if (!r.paidAt) return "Paid";
    const late = daysUntil(r.paidAt, new Date(r.dueDate));
    return `Paid ${formatPHDate(r.paidAt)}${late > 0 ? `, ${late} day${late === 1 ? "" : "s"} late` : ""}`;
  }
  if (r.state === "VERIFYING") return "Not yet accepted, slip waiting to be checked";
  const days = daysUntil(r.dueDate, now);
  const when = days < 0 ? `${-days} day${days === -1 ? "" : "s"} past due` : days === 0 ? "due today" : "not yet due";
  const why = r.leaseEnded
    ? "lease ended"
    : r.state === "REJECTED"
      ? "slip rejected"
      : r.state === "NO_BILL"
        ? "no bill sent"
        : "";
  return `Not paid, ${when}${why ? `, ${why}` : ""}`;
}

/** Past due first, then other unpaid, then paid; each by due date and shop. */
export function sortPeriodRows(rows: PeriodRow[], now: Date = systemNow()) {
  const rank = (r: PeriodRow) => (isPastDue(r, now) ? 0 : isPaid(r) ? 2 : 1);
  return [...rows].sort((a, b) => rank(a) - rank(b) || a.dueDate.localeCompare(b.dueDate) || a.shopName.localeCompare(b.shopName));
}

export function periodTotals(rows: PeriodRow[], now: Date = systemNow()) {
  const line = (list: PeriodRow[]) => ({ count: list.length, amount: sumAmounts(list) });
  return {
    due: line(rows),
    paid: line(rows.filter(isPaid)),
    unpaid: line(rows.filter((r) => !isPaid(r))),
    pastDue: line(rows.filter((r) => isPastDue(r, now))),
  };
}

export function periodLabel(r: Pick<PeriodReport, "from" | "to">) {
  const [from, to] = [r.from, r.to].map((d) => formatPHDate(`${d}T12:00:00+08:00`));
  return from === to ? from : `${from} to ${to}`;
}

/** The report as a CSV file that Excel and Google Sheets open directly. */
export function periodCsv(report: PeriodReport) {
  const t = periodTotals(report.rows);
  const lines: unknown[][] = [
    ["Collection report by due date"],
    ["Due from", report.from],
    ["Due to", report.to],
    [],
    ["", "Bills", "Amount (PHP)"],
    ["Due", String(t.due.count), t.due.amount],
    ["Paid", String(t.paid.count), t.paid.amount],
    ["Not paid", String(t.unpaid.count), t.unpaid.amount],
    ["Of which past due", String(t.pastDue.count), t.pastDue.amount],
    [],
    ["Shop", "Unit", "Invoice", "For", "Due date", "Status", "Method", "Amount (PHP)"],
    ...sortPeriodRows(report.rows).map((r) => [
      r.shopName,
      r.unitId ?? "",
      r.invoiceNumber ?? "",
      r.rent ? "Rent" : "Other charges",
      toPHDateInput(r.dueDate),
      periodStatus(r),
      r.method ?? "",
      r.amount,
    ]),
  ];
  if (report.notDue.length) {
    lines.push(
      [],
      ["No rent due in these dates"],
      ["Shop", "Unit", "Lease paid through"],
      ...report.notDue.map((n) => [n.shopName, n.unitId, toPHDateInput(n.paidThrough)]),
    );
  }
  return toCsv(lines);
}
