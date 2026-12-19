/**
 * Lease contracts: the agreement for one space over a fixed term. It is printed,
 * signed at the mall office, and the signed copy is uploaded. A renewal is a new
 * contract starting when the last one ends. Safe to import from client and
 * server code.
 */
import { TERM_CHOICES, addDays, addMonths, daysUntil, peso } from "@/lib/leasing";
import { formatPHDate, phDayStart, toPHDateInput } from "@/lib/ph-date";
import { systemNow } from "@/lib/clock";

export const CONTRACT_FOLDER = "contracts";
/** A contract this close to its end reads as "Ending soon". */
export const CONTRACT_SOON_DAYS = 60;
/** Days before the end when the tenant and staff are reminded. */
export const CONTRACT_NOTICE_DAYS = [60, 30];
const MAX_AMOUNT = 10_000_000;

export type ContractStatus = "WAITING" | "UPCOMING" | "ACTIVE" | "ENDING" | "ENDED" | "CANCELLED";

export const CONTRACT_STATUS_LABEL: Record<ContractStatus, string> = {
  WAITING: "Waiting for signature",
  UPCOMING: "Signed, starts later",
  ACTIVE: "Active",
  ENDING: "Ending soon",
  ENDED: "Ended",
  CANCELLED: "Cancelled",
};

type Dated = { startDate: Date | string; endDate: Date | string; cancelledAt?: Date | string | null };

/** `endDate` is the day after the last day covered. */
export function contractStatus(
  contract: Dated & { signed: boolean },
  leaseActive: boolean,
  now: Date = systemNow(),
): ContractStatus {
  if (contract.cancelledAt) return "CANCELLED";
  const left = daysUntil(contract.endDate, now);
  if (!leaseActive || left <= 0) return "ENDED";
  if (!contract.signed) return "WAITING";
  if (daysUntil(contract.startDate, now) > 0) return "UPCOMING";
  return left <= CONTRACT_SOON_DAYS ? "ENDING" : "ACTIVE";
}

/** The day after the last day any contract of a lease covers; null without one. */
export function contractedUntil(contracts: Dated[]): Date | null {
  const ends = contracts.filter((c) => !c.cancelledAt).map((c) => new Date(c.endDate).getTime());
  return ends.length ? new Date(Math.max(...ends)) : null;
}

/** What staff choose when they make a contract. */
export type ContractForm = {
  /** YYYY-MM-DD, Manila */
  startOn: string;
  months: number;
  monthlyRent: number;
  deposit: number;
};

const money = (value: unknown) => Math.round(Number(value) * 100) / 100;

/** The checked terms of a new contract, or what is wrong with them. */
export function checkContract(form: ContractForm, existing: Dated[], now: Date = systemNow()) {
  const typed = String(form?.startOn ?? "");
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(typed) ? phDayStart(typed) : null;
  if (!startDate || Number.isNaN(startDate.getTime()) || toPHDateInput(startDate) !== typed) return "Enter the contract start date.";
  if (typed < "2000-01-01" || startDate > addMonths(now, 24)) return "Check the year of the start date.";
  const months = Number(form?.months);
  if (!(TERM_CHOICES as readonly number[]).includes(months)) return "Choose the contract length.";
  const monthlyRent = money(form?.monthlyRent);
  if (!Number.isFinite(monthlyRent) || monthlyRent <= 0 || monthlyRent > MAX_AMOUNT) return "Enter the monthly rent.";
  const deposit = String(form?.deposit ?? "").trim() === "" ? NaN : money(form.deposit);
  if (!Number.isFinite(deposit) || deposit < 0 || deposit > MAX_AMOUNT) return "Enter the security deposit. Use 0 if there is none.";
  const endDate = addMonths(startDate, months);
  const overlap = existing.find(
    (c) => !c.cancelledAt && daysUntil(startDate, new Date(c.endDate)) < 0 && daysUntil(endDate, new Date(c.startDate)) > 0,
  );
  if (overlap) {
    return `This overlaps the contract for ${periodText(overlap.startDate, overlap.endDate)}. Start on or after ${formatPHDate(overlap.endDate)}, or cancel that contract.`;
  }
  return { startDate, endDate, months, monthlyRent, deposit };
}

/** The page of one contract, with its payment schedule. */
export const contractHref = (id: string, tenantView: boolean) =>
  `${tenantView ? "/tenantdashboard/payments" : "/admindashboard/tenant-monitoring"}/contracts/${id}`;

/** "Jan 1, 2027 to Dec 31, 2027" */
export const periodText = (startDate: Date | string, endDate: Date | string) =>
  `${formatPHDate(startDate)} to ${formatPHDate(addDays(endDate, -1))}`;

/** The parties and the space, as saved with the contract. */
export type ContractParties = {
  shopName: string;
  companyName: string | null;
  ownerName: string | null;
  address: string | null;
  email: string | null;
  phone: string | null;
  floor: string | null;
  sqm: number | null;
};

export type ContractTerm = { title: string; text: string };
export type ContractDetails = ContractParties & { terms: ContractTerm[] };

/** Sample wording for mall management to review before it is relied on. */
export function contractTerms(c: {
  unitId: string;
  startDate: Date;
  endDate: Date;
  months: number;
  monthlyRent: number;
  deposit: number;
  graceDays: number;
}): ContractTerm[] {
  const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
  return [
    {
      title: "Space",
      text: `SR Mall rents Unit ${c.unitId} to the Tenant for the Tenant's business.`,
    },
    {
      title: "Term",
      text: `This contract covers ${c.months} month${c.months === 1 ? "" : "s"}, from ${periodText(c.startDate, c.endDate)}. Staying on after that needs a new contract.`,
    },
    {
      title: "Rent",
      text: `The rent is ${peso(c.monthlyRent)} a month, paid in advance. Each payment is due on the day the rent is paid through, as shown in the Tenant's account. The Tenant may pay at the management office or online with a proof of payment. An online payment counts only after SR Mall approves it.`,
    },
    {
      title: "Security deposit",
      text: c.deposit
        ? `The Tenant gives a security deposit of ${peso(c.deposit)}. After this contract ends, SR Mall returns it less any unpaid rent, unpaid bills and the cost of repairing damage beyond normal wear.`
        : "No security deposit is required under this contract.",
    },
    {
      title: "Other charges",
      text: "Utilities and other fees are not part of the rent. SR Mall bills them separately.",
    },
    {
      title: "Late payment",
      text: c.graceDays
        ? `The Tenant has ${days(c.graceDays)} after the due date to pay in full. If rent is still unpaid after that, the lease ends, the Tenant must leave the space, and amounts already billed remain payable.`
        : "Rent must be paid in full on the due date. If it is unpaid, the lease ends, the Tenant must leave the space, and amounts already billed remain payable.",
    },
    {
      title: "Use of the space",
      text: "The Tenant keeps the space clean and safe and follows the rules of the mall. The Tenant may not sublet or transfer the space, or change its structure, without the written consent of SR Mall.",
    },
    {
      title: "Ending early",
      text: "Ending this contract before its term must be agreed in writing with SR Mall management.",
    },
  ];
}

/** Whether a link and key sent by the browser are a signed copy uploaded here. */
export function isContractFile(url: unknown, key: unknown, cloudName?: string) {
  if (typeof url !== "string" || typeof key !== "string") return false;
  const local = new RegExp(`^local:(${CONTRACT_FOLDER}/[A-Za-z0-9_-]+\\.(?:pdf|jpg|jpeg|png))$`).exec(key);
  if (local) return url === `/uploads/${local[1]}`;
  const cloud = new RegExp(`^cloudinary:(raw|image):(${CONTRACT_FOLDER}/[A-Za-z0-9_-]+(?:\\.(?:pdf|jpg|jpeg|png))?)$`).exec(key);
  if (!cloud || !cloudName) return false;
  const base = `https://res.cloudinary.com/${cloudName}/${cloud[1]}/upload/`;
  if (!url.startsWith(base)) return false;
  return new RegExp(`^(?:v\\d+/)?${cloud[2].replace(/\./g, "\\.")}(?:\\.(?:pdf|jpg|jpeg|png))?$`).test(url.slice(base.length));
}
