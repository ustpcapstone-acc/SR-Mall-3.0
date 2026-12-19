"use server";

import { prisma } from "@srmall/database";
import { requireStaffAny } from "@/lib/action-guard";
import { getLeaseSettings } from "@/lib/leasing-server";
import { PAYMENT_STAFF } from "@/lib/payments-server";
import type { RentRules, TermsAgreed } from "@/lib/terms";

/**
 * The day counts shown in the Terms and Conditions. Public on purpose: visitors
 * read them before reserving a unit or registering as a tenant.
 */
export async function getRentRulesAction(): Promise<{ success: true; data: RentRules } | { success: false }> {
  try {
    const { reminderDays, graceDays, finalWarningDays } = await getLeaseSettings();
    return { success: true, data: { reminderDays, graceDays, finalWarningDays } };
  } catch (error) {
    console.error("[RENT_RULES_ERROR]:", error);
    return { success: false };
  }
}

/** Staff: when one account agreed to the terms, newest first. */
export async function getTermsAgreedAction(userId: string): Promise<{ success: true; data: TermsAgreed[] } | { success: false }> {
  try {
    await requireStaffAny(...PAYMENT_STAFF);
    if (typeof userId !== "string" || !userId) return { success: false };
    const rows = await prisma.termsAcceptance.findMany({ where: { userId, context: { in: ["RESERVATION", "REGISTRATION"] } }, orderBy: { acceptedAt: "desc" }, take: 20 });
    return {
      success: true,
      data: rows.map((r) => ({
        id: r.id,
        context: r.context as TermsAgreed["context"],
        unitId: r.unitId,
        acceptedAt: r.acceptedAt.toISOString(),
        terms: r.terms as TermsAgreed["terms"],
      })),
    };
  } catch (error) {
    console.error("[TERMS_AGREED_ERROR]:", error);
    return { success: false };
  }
}
