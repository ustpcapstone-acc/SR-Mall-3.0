"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { prisma } from "@srmall/database";
import { getPublicViewConfigAction } from "@/app/actions/cms";
import { contactDetails, textLines, type AboutConfig } from "@/lib/about";
import { isMissingTable } from "@/lib/account-roles-server";
import { requireStaffAny } from "@/lib/action-guard";
import { MAX_APPROVED_DAYS, MAX_BRING, cleanBringItem, type BringItem, type VisitItem } from "@/lib/approved-unit";
import { approvedUnitOf } from "@/lib/approved-unit-server";
import { bringList, getApprovedUnitSettings, heldUntil, releaseIfEnded, saveBring, saveDays } from "@/lib/approved-unit-settings-server";
import { auditChanges } from "@/lib/audit";
import { recordAudit } from "@/lib/audit-server";
import { AccessDenied, currentAccount } from "@/lib/auth-server";
import { clockState, systemNow } from "@/lib/clock";
import { daysUntil } from "@/lib/leasing";
import { getVisits, visitChecklist } from "@/lib/office-visit-server";

export type ApprovedUnit = {
  unitId: string;
  /** Their tenant application is already with the office. */
  applied: boolean;
  /** The last day to apply or visit, or null when there's no time limit. */
  until: string | null;
  /** Days until that last day, by System time. 0: it is today, below 0: it passed. */
  daysLeft: number | null;
  /** Admin > Documents: what to bring to the mall office. */
  documents: BringItem[];
  /** The business permit sent with the reservation. */
  permitOnFile: boolean;
  /** What the office recorded when they came by. */
  visit: { visitedAt: string; complete: boolean; items: VisitItem[]; note: string | null } | null;
  office: { address: string; phone: string; email: string; hours: string[] };
};

/** The signed-in customer's approved unit and how to make it their shop, or null. */
export async function getApprovedUnitAction(): Promise<ApprovedUnit | null> {
  try {
    const account = await currentAccount();
    if (account?.type !== "CUSTOMER") return null;
    const unitId = await approvedUnitOf(account.id);
    if (!unitId) return null;
    const settings = await getApprovedUnitSettings();
    const [tenant, documents, until, permits, config, approval] = await Promise.all([
      prisma.tenant.findUnique({ where: { userId: account.id }, select: { status: true } }),
      bringList(settings),
      heldUntil(account.id, settings),
      prisma.spaceReservation.count({ where: { unitId, userId: account.id, permitUrl: { not: null } } }),
      getPublicViewConfigAction(),
      prisma.spaceReservation.findFirst({
        where: { unitId, userId: account.id, status: "APPROVED" },
        orderBy: [{ decidedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
        select: { id: true },
      }),
    ]);
    const now = systemNow();
    // Over from the exact time, also when that is later today.
    const daysLeft = until && (until.getTime() <= now.getTime() ? Math.min(-1, daysUntil(until, now)) : daysUntil(until, now));
    // Real time: release it now. On a simulated date only "Run today's jobs" does.
    if (daysLeft !== null && daysLeft < 0 && !clockState().enabled) {
      after(() => releaseIfEnded(account.id).catch((e) => console.error("[APPROVED_UNIT] release", e)));
    }
    const visit = approval && (await getVisits([approval.id])).get(approval.id);
    const about = (config ?? {}) as AboutConfig;
    const { address, phone, email } = contactDetails(about);
    return {
      unitId,
      applied: tenant?.status === "PENDING",
      until: until?.toISOString() ?? null,
      daysLeft,
      documents,
      permitOnFile: permits > 0,
      visit: visit?.visitedAt
        ? {
            visitedAt: visit.visitedAt.toISOString(),
            complete: !!visit.completedAt,
            items: visitChecklist(documents, visit),
            note: visit.note,
          }
        : null,
      office: { address, phone, email, hours: textLines(about.footerOpeningHours) },
    };
  } catch (error) {
    console.error("[APPROVED_UNIT]", error);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Mall office: Admin > Documents
// ---------------------------------------------------------------------------

type Fail = { success: false; error: string };
const fail = (error: string): Fail => ({ success: false, error });
const errorOf = (e: unknown, fallback: string): Fail => {
  if (e instanceof AccessDenied) return fail(e.message);
  console.error("[OFFICE_VISIT]", e);
  return fail(isMissingTable(e) ? "This can't be saved yet: the database update for it is not done." : fallback);
};
const staffOnly = () => requireStaffAny("tenant_monitoring");
const PAGE = "/admindashboard/documents";

export type OfficeVisit = {
  items: BringItem[];
  /** The office changed the list, so it no longer follows the required documents. */
  own: boolean;
  days: number | null;
};

export async function getOfficeVisitAction(): Promise<{ success: true; data: OfficeVisit } | Fail> {
  try {
    await staffOnly();
    const settings = await getApprovedUnitSettings();
    return { success: true, data: { items: await bringList(settings), own: !!settings.bring, days: settings.days } };
  } catch (e) {
    return errorOf(e, "Couldn't load what customers bring to the office.");
  }
}

/** Adds something to bring, or changes it. The first change makes the list the office's own. */
export async function saveBringItemAction(input: Partial<BringItem>) {
  try {
    const staff = await staffOnly();
    const clean = cleanBringItem(input);
    if (typeof clean === "string") return fail(clean);
    const items = await bringList(await getApprovedUnitSettings());
    const old = input.id ? items.find((i) => i.id === input.id) : null;
    if (input.id && !old) return fail("This was already removed.");
    if (!old && items.length >= MAX_BRING) return fail(`The list can have ${MAX_BRING} at most.`);
    if (items.some((i) => i !== old && i.title.toLowerCase() === clean.title.toLowerCase())) {
      return fail(`${clean.title} is already on the list.`);
    }
    await saveBring(old ? items.map((i) => (i === old ? { id: old.id, ...clean } : i)) : [...items, { id: randomUUID(), ...clean }]);
    await recordAudit(staff.id, {
      area: "TENANTS",
      action: old ? "CHANGED" : "CREATED",
      summary: `${old ? "Changed" : "Added"} ${clean.title} on the list of what to bring to the mall office`,
      ...(old && {
        changes: auditChanges([
          ["Title", old.title, clean.title],
          ["Description", old.description, clean.description],
          ["Requirements", old.requirements, clean.requirements],
        ]),
      }),
    });
    revalidatePath(PAGE);
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't save it. Please try again.");
  }
}

export async function removeBringItemAction(id: string) {
  try {
    const staff = await staffOnly();
    const items = await bringList(await getApprovedUnitSettings());
    const gone = items.find((i) => i.id === id);
    if (!gone) return fail("This was already removed.");
    await saveBring(items.filter((i) => i !== gone));
    await recordAudit(staff.id, {
      area: "TENANTS",
      action: "DELETED",
      summary: `Removed ${gone.title} from the list of what to bring to the mall office`,
    });
    revalidatePath(PAGE);
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't remove it. Please try again.");
  }
}

/** Drops the office's own list and follows the required documents again. */
export async function followRequiredDocumentsAction() {
  try {
    const staff = await staffOnly();
    await saveBring(null);
    await recordAudit(staff.id, {
      area: "TENANTS",
      action: "CHANGED",
      summary: "Made the list of what to bring to the mall office follow the required documents",
    });
    revalidatePath(PAGE);
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't change the list. Please try again.");
  }
}

/** How many days a customer has to use an approved unit. Null: no time limit. */
export async function saveApprovedDaysAction(input: number | null) {
  try {
    const staff = await staffOnly();
    const days = input === null ? null : Number(input);
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > MAX_APPROVED_DAYS)) {
      return fail(`Enter 1 to ${MAX_APPROVED_DAYS} days, or leave it empty for no time limit.`);
    }
    const before = await getApprovedUnitSettings();
    if (before.days === days) return { success: true as const };
    // Turned on or made shorter: units already approved get the full days from today.
    const restart = days !== null && (before.days === null || days < before.days);
    await saveDays(days, days === null ? null : restart ? systemNow() : before.daysSince);
    const words = (n: number | null) => (n === null ? "No time limit" : `${n} day${n === 1 ? "" : "s"}`);
    await recordAudit(staff.id, {
      area: "BOOKINGS",
      action: "CHANGED",
      summary: "Changed how long an approved unit is held",
      changes: auditChanges([["Held for", words(before.days), words(days)]]),
    });
    revalidatePath(PAGE);
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't save the time limit. Please try again.");
  }
}
