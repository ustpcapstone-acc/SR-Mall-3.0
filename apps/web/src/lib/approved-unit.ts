/**
 * Approved reservations, client/server safe: what the customer brings to the
 * mall office, and how long the unit is held (Admin > Documents).
 */
import { DESCRIPTION_MAX, REQUIREMENTS_MAX, TITLE_MAX } from "@/lib/required-documents";

export type BringItem = {
  id: string;
  title: string;
  description: string;
  /** What the copy must show, one per line. */
  requirements: string;
};

/** One thing on the list, and whether the office has it. */
export type VisitItem = { id: string; title: string; received: boolean };

/** Bookings > Office visits. */
export type VisitStatus = "NOT_VISITED" | "INCOMPLETE" | "COMPLETE" | "APPLIED" | "TENANT" | "RELEASED";
export const VISIT_NOTE_MAX = 300;

export const MAX_BRING = 30;
export const MAX_APPROVED_DAYS = 90;
/** The customer is reminded this many days before the unit is released. */
export const REMIND_DAYS = 2;

/** On the list until the office changes it: the reservation asks for one too. */
export const PERMIT_ITEM: BringItem = {
  id: "permit",
  title: "Business permit",
  description: "Your current business permit.",
  requirements: "",
};

export const isPermit = (title: string) => /\bpermit\b/i.test(title);

/** What the office typed, trimmed, or why it can't be saved. */
export function cleanBringItem(input: Partial<BringItem>): Omit<BringItem, "id"> | string {
  const title = String(input?.title ?? "").trim();
  const description = String(input?.description ?? "").trim();
  const requirements = String(input?.requirements ?? "").replace(/\r\n/g, "\n").trim();
  if (title.length < 2) return "Enter the title.";
  if (title.length > TITLE_MAX) return `Keep the title to ${TITLE_MAX} characters.`;
  if (description.length > DESCRIPTION_MAX) return `Keep the description to ${DESCRIPTION_MAX} characters.`;
  if (requirements.length > REQUIREMENTS_MAX) return `Keep the requirements to ${REQUIREMENTS_MAX} characters.`;
  return { title, description, requirements };
}
