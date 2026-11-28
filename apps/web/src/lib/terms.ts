/**
 * Terms a customer agrees to before reserving a unit or registering as a
 * tenant: what happens when rent isn't paid by the due date. Sample wording for
 * mall management to review. The day counts come from the lease settings, so
 * the text always matches what the system does (see lib/leasing-server).
 * Safe to import from client and server code.
 */
import type { LeaseSettingsData } from "@/lib/leasing";
import { RESEND_DAYS } from "@/lib/payment-proof";

export type RentRules = Pick<LeaseSettingsData, "reminderDays" | "graceDays" | "finalWarningDays">;

export const TERMS_ERROR = "Please read and agree to the Terms and Conditions.";

/** Where someone agreed. */
export type TermsContext = "RESERVATION" | "REGISTRATION";

/** One saved agreement, with the wording as it read then. */
export type TermsAgreed = {
  id: string;
  context: TermsContext;
  unitId: string | null;
  acceptedAt: string;
  terms: { title: string; text: string }[];
};

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

/** "reminders 7 days and 1 day before the due date, and a notice " */
function reminderText(values: number[]) {
  const list = [...values].sort((a, b) => b - a).map(days);
  const last = list.pop();
  if (!last) return "";
  const when = list.length ? `${list.join(", ")} and ${last}` : last;
  return `${list.length ? "reminders" : "a reminder"} ${when} before the due date, and a notice `;
}

export function rentTerms({ reminderDays, graceDays, finalWarningDays }: RentRules) {
  return [
    {
      title: "Due date",
      text: "Rent is paid in advance. Your next payment is due on the day your lease is paid through. You can see that date and your bills under Payments in your tenant account.",
    },
    {
      title: "Reminders",
      text: `SR Mall sends ${reminderText(reminderDays) || "a notice "}on the due date. Rent stays due even if you miss a reminder.`,
    },
    {
      title: "If you cannot pay by the due date",
      text: graceDays
        ? `You have a grace period of ${days(graceDays)} after the due date to pay in full, at the management office or by uploading a payment proof for your bill.${finalWarningDays ? " A final notice is sent before the grace period ends." : ""}`
        : "There is no grace period. Rent must be paid in full on the due date.",
    },
    {
      title: "If rent is still unpaid",
      text: `${graceDays ? "When the grace period ends" : "After the due date"} without payment, your lease ends. You must leave the unit and SR Mall may offer it to another applicant.`,
    },
    {
      title: "Payments being checked",
      text: `The lease is not ended while a payment proof you uploaded is waiting to be checked, or just after a payment on your lease was corrected by staff. If a proof is rejected, the bill is unpaid again and you have ${days(RESEND_DAYS)} to send it again before the lease can end.`,
    },
    {
      title: "Amounts you owe",
      text: "Ending the lease does not cancel bills that were already sent to you.",
    },
    {
      title: "Renting again",
      text: "To rent again after a lease ends for non-payment, you must send a new request. SR Mall may approve or decline it.",
    },
    {
      title: "Ask early",
      text: "If you expect to pay late, contact the management office as soon as you can. Contacting the office does not by itself move the due date or extend the grace period.",
    },
  ];
}
