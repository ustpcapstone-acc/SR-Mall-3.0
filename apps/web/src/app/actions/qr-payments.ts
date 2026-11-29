"use server";

import { auditChanges } from "@/lib/audit";
import { audited } from "@/lib/audit-server";
import { revalidatePath } from "next/cache";
import { prisma } from "@srmall/database";
import { requireAccount, requireStaffAny } from "@/lib/action-guard";
import { AccessDenied } from "@/lib/auth-server";
import { staffActor } from "@/lib/payments-server";
import { checkQrPayments, parseQrPayments, type QrPayment, type QrPaymentList } from "@/lib/payment-proof";

const cloudName = () => process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME;

/** The ways to pay online, for tenants paying a bill and the staff who set them. */
export async function getQrPaymentsAction(): Promise<{ success: true; data: QrPaymentList } | { success: false; error: string }> {
  try {
    const account = await requireAccount();
    if (account.type !== "TENANT" && account.type !== "ADMIN") throw new AccessDenied();
    const row = await prisma.leaseSettings.findUnique({ where: { id: "singleton" }, select: { qrPayments: true } });
    return { success: true, data: parseQrPayments(row?.qrPayments) };
  } catch (e) {
    if (e instanceof AccessDenied) return { success: false, error: e.message };
    console.error("[QR_PAYMENTS]", e);
    return { success: false, error: "Couldn't load the payment QR codes." };
  }
}

/**
 * Replace the list of ways to pay. This decides where tenants send money, so it
 * needs the Payments permission, and who saved it is kept with the list.
 */
export async function saveQrPaymentsAction(items: QrPayment[]): Promise<{ success: true } | { success: false; error: string }> {
  try {
    const staff = await requireStaffAny("payments");
    const checked = checkQrPayments(items, cloudName());
    if (typeof checked === "string") return { success: false, error: checked };
    const by = await staffActor(staff.id);
    const qrPayments = { items: checked, updatedAt: new Date().toISOString(), updatedBy: by.name };
    const saved = await prisma.leaseSettings.findUnique({ where: { id: "singleton" }, select: { qrPayments: true } });
    const ways = (list: QrPayment[]) => list.map((q) => `${q.method}, ${q.accountName}, ${q.accountNumber}`);
    await audited(
      staff.id,
      {
        area: "PAYMENTS",
        action: "CHANGED",
        summary: "Changed the payment QR codes",
        changes: auditChanges([["Ways to pay", ways(parseQrPayments(saved?.qrPayments).items), ways(checked)]]),
      },
      prisma.leaseSettings.upsert({
        where: { id: "singleton" },
        update: { qrPayments },
        create: { id: "singleton", qrPayments },
      }),
    );
    revalidatePath("/tenantdashboard/payments");
    return { success: true };
  } catch (e) {
    if (e instanceof AccessDenied) return { success: false, error: e.message };
    console.error("[QR_PAYMENTS]", e);
    return { success: false, error: "Couldn't save the payment QR codes." };
  }
}
