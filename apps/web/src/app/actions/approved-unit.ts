"use server";

import { prisma } from "@srmall/database";
import { getPublicViewConfigAction } from "@/app/actions/cms";
import { contactDetails, textLines, type AboutConfig } from "@/lib/about";
import { approvedUnitOf } from "@/lib/approved-unit-server";
import { currentAccount } from "@/lib/auth-server";
import { requirementLines } from "@/lib/required-documents";

export type ApprovedUnit = {
  unitId: string;
  /** Their tenant application is already with the office. */
  applied: boolean;
  /** Admin > Documents: what the office asks from new tenants. */
  documents: { id: string; title: string; description: string | null; lines: string[] }[];
  /** The business permit sent with the reservation. */
  permitOnFile: boolean;
  office: { address: string; phone: string; email: string; hours: string[] };
};

/** The signed-in customer's approved unit and how to make it their shop, or null. */
export async function getApprovedUnitAction(): Promise<ApprovedUnit | null> {
  try {
    const account = await currentAccount();
    if (account?.type !== "CUSTOMER") return null;
    const unitId = await approvedUnitOf(account.id);
    if (!unitId) return null;
    const [tenant, documents, permits, config] = await Promise.all([
      prisma.tenant.findUnique({ where: { userId: account.id }, select: { status: true } }),
      prisma.requiredDocument.findMany({
        orderBy: { createdAt: "asc" },
        select: { id: true, title: true, description: true, requirements: true },
      }),
      prisma.spaceReservation.count({ where: { unitId, userId: account.id, permitUrl: { not: null } } }),
      getPublicViewConfigAction(),
    ]);
    const about = (config ?? {}) as AboutConfig;
    const { address, phone, email } = contactDetails(about);
    return {
      unitId,
      applied: tenant?.status === "PENDING",
      documents: documents.map((d) => ({
        id: d.id,
        title: d.title,
        description: d.description,
        lines: requirementLines(d.requirements ?? ""),
      })),
      permitOnFile: permits > 0,
      office: { address, phone, email, hours: textLines(about.footerOpeningHours) },
    };
  } catch (error) {
    console.error("[APPROVED_UNIT]", error);
    return null;
  }
}
