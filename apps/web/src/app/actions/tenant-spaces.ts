"use server";

/** Admin Dashboard: the spaces each current tenant is renting right now. */
import { prisma } from "@srmall/database";
import { requireStaffAny } from "@/lib/action-guard";
import type { TenantSpaces } from "@/lib/tenant-spaces";

/** Placeholders a tenant carries before a space is given. */
const NO_UNIT = new Set(["", "UNASSIGNED", "PENDING", "PENDING_ASSIGNMENT"]);

export async function getTenantSpacesAction(): Promise<{ success: true; data: TenantSpaces[] } | { success: false; error: string }> {
  try {
    // The same people who can open Tenant Monitoring, where these leases are listed.
    await requireStaffAny("tenant_monitoring", "payments");
    const tenants = await prisma.tenant.findMany({
      where: { status: "ACTIVE" },
      orderBy: { shopName: "asc" },
      select: {
        id: true,
        shopName: true,
        unitId: true,
        user: { select: { name: true, email: true } },
        leases: { where: { status: "ACTIVE" }, orderBy: { startDate: "asc" }, select: { unitId: true, startDate: true, endDate: true, monthlyRent: true } },
      },
    });
    // The listed rent, for tenants whose space has no lease on record.
    const legacy = tenants.filter((t) => !t.leases.length && !NO_UNIT.has(t.unitId)).map((t) => t.unitId);
    const slots = legacy.length ? await prisma.areaSlot.findMany({ where: { unit_id: { in: legacy } }, select: { unit_id: true, base_rent: true } }) : [];
    const listed = new Map(slots.map((s) => [s.unit_id, s.base_rent]));

    return {
      success: true,
      data: tenants.map((t): TenantSpaces => {
        const noLease = !t.leases.length && !NO_UNIT.has(t.unitId);
        const spaces = t.leases.length
          ? t.leases.map((l) => ({ unitId: l.unitId, monthlyRent: l.monthlyRent, startDate: l.startDate.toISOString(), endDate: l.endDate.toISOString() }))
          : noLease
            ? [{ unitId: t.unitId, monthlyRent: listed.get(t.unitId) ?? null, startDate: null, endDate: null }]
            : [];
        return {
          id: t.id,
          shopName: t.shopName,
          ownerName: t.user?.name ?? null,
          email: t.user?.email ?? null,
          spaces,
          monthlyRent: spaces.reduce((sum, s) => sum + (s.monthlyRent ?? 0), 0),
          noLease,
        };
      }),
    };
  } catch (e) {
    console.error("[TENANT_SPACES]", e);
    return { success: false, error: "Couldn't load the tenants' spaces." };
  }
}
