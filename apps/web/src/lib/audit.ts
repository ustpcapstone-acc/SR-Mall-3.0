/**
 * The audit log: who did what in the staff portal. Safe to import from client
 * and server code; lib/audit-server writes the entries.
 */
import { toCsv } from "@/lib/collections";
import { formatPHDateTime } from "@/lib/ph-date";

export const AUDIT_AREAS = {
  SIGN_IN: "Sign-ins",
  STAFF: "Staff and roles",
  USERS: "User accounts",
  TENANTS: "Tenants",
  SPACES: "Units and floors",
  LEASES: "Leases and rent",
  BOOKINGS: "Bookings",
  ADS: "Ads and shop sales",
  WEBSITE: "Website content",
  MESSAGES: "Messages",
  PAYMENTS: "Payments and bills",
  COMPLAINTS: "Complaints",
} as const;
export type AuditArea = keyof typeof AUDIT_AREAS;

export const AUDIT_ACTIONS = {
  SIGNED_IN: "Signed in",
  SIGN_IN_FAILED: "Failed sign-in",
  CREATED: "Added",
  CHANGED: "Changed",
  DELETED: "Deleted",
  ENDED: "Ended",
  BLOCKED: "Blocked",
  UNBLOCKED: "Unblocked",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  RECORDED: "Recorded",
  VOIDED: "Voided",
  SENT: "Sent",
  CANCELLED: "Cancelled",
  RECOVERED: "Recovered",
} as const;
export type AuditAction = keyof typeof AUDIT_ACTIONS;

export type AuditChange = { field: string; before: string; after: string };

export type AuditRow = {
  id: string;
  createdAt: string;
  actorName: string | null;
  actorEmail: string | null;
  actorRole: string | null;
  area: AuditArea;
  action: AuditAction;
  summary: string;
  changes: AuditChange[];
  reason: string | null;
};

export type AuditFilter = {
  search?: string;
  area?: string;
  action?: string;
  /** The staff account's id. */
  actorId?: string;
  /** "YYYY-MM-DD", Philippine days, both included. */
  from?: string;
  to?: string;
};

type Value = string | number | boolean | null | undefined | string[];

const shown = (value: Value) => {
  const text = Array.isArray(value) ? value.join(", ") : value === null || value === undefined ? "" : String(value);
  return text.trim() ? text.trim().slice(0, 500) : "-";
};

/** The fields that differ, as [label, before, after]. */
export function auditChanges(fields: [string, Value, Value][]): AuditChange[] {
  return fields
    .map(([field, before, after]) => ({ field, before: shown(before), after: shown(after) }))
    .filter((c) => c.before !== c.after);
}

/** Facts about something added or removed, as one-sided changes. */
export const auditFacts = (side: "before" | "after", facts: [string, Value][]): AuditChange[] =>
  facts.map(([field, value]) => ({
    field,
    before: side === "before" ? shown(value) : "-",
    after: side === "after" ? shown(value) : "-",
  }));

export const auditWho = (r: Pick<AuditRow, "actorName" | "actorEmail">) => r.actorName || r.actorEmail || "Unknown";

/** The list as a CSV file that Excel and Google Sheets open directly. */
export function auditCsv(rows: AuditRow[]) {
  return toCsv([
    ["Date and time", "Who", "Email", "Role", "Area", "Action", "What happened", "Details", "Reason"],
    ...rows.map((r) => [
      formatPHDateTime(r.createdAt),
      auditWho(r),
      r.actorEmail ?? "",
      r.actorRole ?? "",
      AUDIT_AREAS[r.area] ?? r.area,
      AUDIT_ACTIONS[r.action] ?? r.action,
      r.summary,
      r.changes.map((c) => `${c.field}: ${c.before} to ${c.after}`).join("; "),
      r.reason ?? "",
    ]),
  ]);
}
