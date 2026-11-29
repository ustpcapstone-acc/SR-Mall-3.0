import type { Prisma } from "@prisma/client";
import { prisma } from "@srmall/database";
import type { PaymentAction } from "@/lib/payments";
import { auditFacts, type AuditAction } from "@/lib/audit";
import { auditor } from "@/lib/audit-server";
import { peso } from "@/lib/leasing";
import { formatPHDate } from "@/lib/ph-date";
import type { StaffPermission } from "@/lib/permissions";

/** Staff who may see bills and act on payments. */
export const PAYMENT_STAFF: StaffPermission[] = ["tenant_monitoring", "payments"];

export type Actor = { id: string; name: string | null };

/** The name written next to what a staff member did. */
export async function staffActor(id: string): Promise<Actor> {
  const user = await prisma.user.findUnique({ where: { id }, select: { name: true, email: true } });
  return { id, name: user?.name || user?.email || null };
}

/** How each payment history line reads in the audit log. */
const AUDITED: Record<PaymentAction, [AuditAction, string]> = {
  RECORDED: ["RECORDED", "Recorded a payment for"],
  SLIP_APPROVED: ["APPROVED", "Approved the payment proof for"],
  SLIP_REJECTED: ["REJECTED", "Rejected the payment proof for"],
  VOIDED: ["VOIDED", "Voided the payment of"],
  BILL_SENT: ["SENT", "Sent the bill"],
  BILL_CANCELLED: ["CANCELLED", "Cancelled the bill"],
};

/**
 * Add one line to the payment history, and to the audit log with it. Lines are
 * never changed or removed. `by` is always a staff member.
 */
export async function logPayment(
  tx: Prisma.TransactionClient,
  entry: {
    invoiceId: string;
    invoiceNumber: string;
    tenantId: string;
    action: PaymentAction;
    amount: number;
    method?: string | null;
    referenceNo?: string | null;
    paidOn?: Date | null;
    reason?: string | null;
    slipUrl?: string | null;
    by: Actor;
  },
) {
  const { by, ...line } = entry;
  const tenant = await tx.tenant.findUnique({ where: { id: line.tenantId }, select: { shopName: true } });
  await tx.paymentLog.create({ data: { ...line, shopName: tenant?.shopName ?? null, actorId: by.id, actorName: by.name } });
  const [action, words] = AUDITED[line.action];
  const facts: [string, string | null | undefined][] = [
    ["Method", line.method],
    ["Reference", line.referenceNo],
    ["Payment date", line.paidOn ? formatPHDate(line.paidOn) : null],
  ];
  const audit = await auditor(by.id, tx);
  await tx.auditLog.create({
    data: audit({
      area: "PAYMENTS",
      action,
      targetId: line.invoiceId,
      summary: `${words} ${line.invoiceNumber} of ${tenant?.shopName || "New shop"}, ${peso(line.amount)}`,
      changes: auditFacts("after", facts.filter(([, value]) => value)),
      reason: line.reason,
    }),
  });
}
