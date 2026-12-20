"use server";

/** Reading a space's activity log. The store owner only; nothing here changes it. */
import type { Prisma } from "@prisma/client";
import { prisma } from "@srmall/database";
import { AccessDenied } from "@/lib/auth-server";
import type { AuditAction, AuditChange } from "@/lib/audit";
import { PAGE_SIZE, clampPage } from "@/lib/paging";
import { phDayEnd, phDayStart } from "@/lib/ph-date";
import { SPACE_AREA, SPACE_LOG_SECTIONS, type SpaceLogFilter, type SpaceLogRow, type SpaceLogSection } from "@/lib/space-log";
import { requireTenantOwner, resolveWorkspace } from "@/lib/workspace-server";

const day = (value: unknown, make: (ymd: string) => Date) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = make(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
};

export async function getSpaceLogAction(input: SpaceLogFilter = {}) {
  try {
    const tenant = await requireTenantOwner();
    const { lease } = await resolveWorkspace(tenant.id);
    if (!lease) return { success: false as const, error: "Open a space first. Each rented space has its own activity log." };

    const base: Prisma.AuditLogWhereInput = { targetId: lease.id, area: { startsWith: SPACE_AREA } };
    const search = typeof input.search === "string" ? input.search.trim().slice(0, 100) : "";
    const from = day(input.from, phDayStart);
    const to = day(input.to, phDayEnd);
    const where: Prisma.AuditLogWhereInput = {
      ...base,
      ...(input.section && input.section in SPACE_LOG_SECTIONS && { area: input.section }),
      ...(input.actorId && { actorId: String(input.actorId) }),
      ...((from || to) && { createdAt: { ...(from && { gte: from }), ...(to && { lte: to }) } }),
      ...(search && {
        OR: (["summary", "actorName", "actorEmail", "reason"] as const).map((field) => ({
          [field]: { contains: search, mode: "insensitive" as const },
        })),
      }),
    };
    const [total, all, people] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.count({ where: base }),
      prisma.auditLog.findMany({
        where: { ...base, actorId: { not: null } },
        distinct: ["actorId"],
        orderBy: { createdAt: "desc" },
        select: { actorId: true, actorName: true, actorEmail: true },
      }),
    ]);
    const page = clampPage(input.page, total);
    const rows = await prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    });
    return {
      success: true as const,
      data: {
        unitId: lease.unitId,
        total,
        all,
        page,
        people: people.map((p) => ({ id: p.actorId!, name: p.actorName || p.actorEmail || "Removed account" })),
        rows: rows.map(
          (r): SpaceLogRow => ({
            id: r.id,
            createdAt: r.createdAt.toISOString(),
            actorName: r.actorName || r.actorEmail || "Removed account",
            actorEmail: r.actorEmail,
            actorRole: r.actorRole ?? "",
            section: r.area as SpaceLogSection,
            action: r.action as AuditAction,
            summary: r.summary,
            changes: Array.isArray(r.changes) ? (r.changes as AuditChange[]) : [],
            reason: r.reason,
          }),
        ),
      },
    };
  } catch (error) {
    if (error instanceof AccessDenied) return { success: false as const, error: error.message };
    console.error("[SPACE_LOG_READ]", error);
    return { success: false as const, error: "Couldn't load the activity log." };
  }
}
