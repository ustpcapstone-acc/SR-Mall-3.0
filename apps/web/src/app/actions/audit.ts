"use server";

/** Reading the audit log. Superuser only; nothing here changes it. */
import { SPACE_AREA } from "@/lib/space-log";
import type { Prisma } from "@prisma/client";
import { prisma } from "@srmall/database";
import { AccessDenied, requireSuperuser } from "@/lib/auth-server";
import { AUDIT_ACTIONS, AUDIT_AREAS, type AuditChange, type AuditFilter, type AuditRow } from "@/lib/audit";
import { PAGE_SIZE, clampPage } from "@/lib/paging";
import { phDayEnd, phDayStart } from "@/lib/ph-date";

/** The filter value for entries the system wrote on its own. */
const SYSTEM = "system";
/** The most entries one spreadsheet holds. */
const EXPORT_LIMIT = 5000;

const day = (value: string | undefined, make: (ymd: string) => Date) => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = make(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
};

/** Store activity logs share the table but are each store's own (lib/space-log). */
const MALL: Prisma.AuditLogWhereInput = { NOT: { area: { startsWith: SPACE_AREA } } };

function whereOf(f: AuditFilter): Prisma.AuditLogWhereInput {
  const search = typeof f.search === "string" ? f.search.trim().slice(0, 100) : "";
  const from = day(f.from, phDayStart);
  const to = day(f.to, phDayEnd);
  return {
    ...MALL,
    ...(f.area && f.area in AUDIT_AREAS && { area: f.area }),
    ...(f.action && f.action in AUDIT_ACTIONS && { action: f.action }),
    ...(f.actorId && (f.actorId === SYSTEM ? { actorRole: "System" } : { actorId: String(f.actorId) })),
    ...((from || to) && { createdAt: { ...(from && { gte: from }), ...(to && { lte: to }) } }),
    ...(search && {
      OR: (["summary", "actorName", "actorEmail", "reason"] as const).map((field) => ({
        [field]: { contains: search, mode: "insensitive" as const },
      })),
    }),
  };
}

type Found = Awaited<ReturnType<typeof prisma.auditLog.findMany>>[number];

const toRow = (r: Found): AuditRow => ({
  id: r.id,
  createdAt: r.createdAt.toISOString(),
  actorName: r.actorName,
  actorEmail: r.actorEmail,
  actorRole: r.actorRole,
  area: r.area as AuditRow["area"],
  action: r.action as AuditRow["action"],
  summary: r.summary,
  changes: Array.isArray(r.changes) ? (r.changes as AuditChange[]) : [],
  reason: r.reason,
});

const newest: Prisma.AuditLogOrderByWithRelationInput[] = [{ createdAt: "desc" }, { id: "desc" }];

const problem = (error: unknown) => {
  if (error instanceof AccessDenied) return error.message;
  console.error("[AUDIT_LOG_ERROR]:", error);
  return "Couldn't load the audit log.";
};

/** One page of the log, newest first, with the staff who appear in it. */
export async function getAuditLogAction(input: AuditFilter & { page?: number } = {}) {
  try {
    await requireSuperuser();
    const where = whereOf(input);
    const [total, all, people] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.count({ where: MALL }),
      prisma.auditLog.findMany({
        where: { ...MALL, actorId: { not: null } },
        distinct: ["actorId"],
        orderBy: { createdAt: "desc" },
        select: { actorId: true, actorName: true, actorEmail: true },
      }),
    ]);
    const page = clampPage(input.page, total);
    const rows = await prisma.auditLog.findMany({ where, orderBy: newest, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE });
    return {
      success: true as const,
      data: {
        rows: rows.map(toRow),
        total,
        all,
        page,
        people: [
          ...people.map((p) => ({ id: p.actorId!, name: p.actorName || p.actorEmail || "Unknown" })).sort((a, b) => a.name.localeCompare(b.name)),
          { id: SYSTEM, name: "System" },
        ],
      },
    };
  } catch (error) {
    return { success: false as const, error: problem(error) };
  }
}

/** Every entry matching the filters, for the spreadsheet. */
export async function exportAuditLogAction(input: AuditFilter = {}) {
  try {
    await requireSuperuser();
    const rows = await prisma.auditLog.findMany({ where: whereOf(input), orderBy: newest, take: EXPORT_LIMIT + 1 });
    return {
      success: true as const,
      data: { rows: rows.slice(0, EXPORT_LIMIT).map(toRow), cut: rows.length > EXPORT_LIMIT },
    };
  } catch (error) {
    return { success: false as const, error: problem(error) };
  }
}
