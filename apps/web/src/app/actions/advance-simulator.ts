"use server";

/**
 * The data behind the advance payment simulator in the admin top bar. It only
 * reads: nothing here saves a payment.
 */
import { prisma } from "@srmall/database";
import { requireStaffAny } from "@/lib/action-guard";
import { contractedUntil } from "@/lib/contracts";
import { getLeaseSettings } from "@/lib/leasing-server";
import { PAYMENT_STAFF } from "@/lib/payments-server";
import { OPEN_BILL, isAdvanceBill, isRentBill, monthsCovered, sameDay } from "@/lib/rent-bills";
import type { SimAdvance, SimLease } from "@/lib/advance-simulator";
import type { LeaseSettingsData } from "@/lib/leasing";

export type AdvanceSimulatorData = { settings: LeaseSettingsData; leases: SimLease[] };

export async function getAdvanceSimulatorAction() {
  try {
    await requireStaffAny(...PAYMENT_STAFF);
    const [settings, leases] = await Promise.all([
      getLeaseSettings(),
      prisma.lease.findMany({
        where: { status: "ACTIVE" },
        select: {
          id: true,
          tenantId: true,
          unitId: true,
          endDate: true,
          monthlyRent: true,
          tenant: { select: { shopName: true } },
          shop: { select: { shopName: true } },
          contracts: { where: { cancelledAt: null }, orderBy: { endDate: "desc" }, select: { contractNumber: true, startDate: true, endDate: true } },
          invoices: {
            where: { status: { not: "VOID" }, periodStart: { not: null }, periodEnd: { not: null } },
            orderBy: { periodStart: "desc" },
            select: {
              invoiceNumber: true,
              amount: true,
              status: true,
              description: true,
              leaseId: true,
              periodStart: true,
              periodEnd: true,
              paidAt: true,
              updatedAt: true,
              paymentMethod: true,
            },
          },
        },
      }),
    ]);

    const data: AdvanceSimulatorData = {
      settings,
      leases: leases
        .map((l): SimLease => {
          const open = l.invoices.find((b) => OPEN_BILL.includes(b.status) && sameDay(b.periodStart!, l.endDate));
          const advances: SimAdvance[] = l.invoices
            .filter((b) => monthsCovered(b.periodStart!, b.periodEnd!) > 1 || isAdvanceBill(b))
            .map((b) => ({
              invoiceNumber: b.invoiceNumber,
              months: monthsCovered(b.periodStart!, b.periodEnd!),
              amount: Number(b.amount) || 0,
              status: b.status,
              periodStart: b.periodStart!.toISOString(),
              periodEnd: b.periodEnd!.toISOString(),
              paidAt: b.status === "PAID" ? (b.paidAt ?? b.updatedAt).toISOString() : null,
              method: b.paymentMethod,
              byTenant: isAdvanceBill(b),
            }));
          const until = contractedUntil(l.contracts);
          return {
            id: l.id,
            tenantId: l.tenantId,
            shopName: l.shop?.shopName || l.tenant.shopName || "New shop",
            unitId: l.unitId,
            monthlyRent: l.monthlyRent,
            paidThrough: l.endDate.toISOString(),
            contractEnd: until?.toISOString() ?? null,
            contractNumber: l.contracts[0]?.contractNumber ?? null,
            openBill: open
              ? {
                  invoiceNumber: open.invoiceNumber,
                  amount: Number(open.amount) || 0,
                  status: open.status,
                  periodStart: open.periodStart!.toISOString(),
                  periodEnd: open.periodEnd!.toISOString(),
                }
              : null,
            hasOpenBill: l.invoices.some((b) => OPEN_BILL.includes(b.status) && isRentBill(b)),
            advances,
          };
        })
        .sort((a, b) => a.shopName.localeCompare(b.shopName) || a.unitId.localeCompare(b.unitId)),
    };
    return { success: true as const, data };
  } catch (error) {
    console.error("[ADVANCE_SIMULATOR_ERROR]:", error);
    return { success: false as const, error: "Couldn't load the tenants." };
  }
}
