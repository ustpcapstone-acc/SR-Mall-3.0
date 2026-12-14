import { prisma } from "@srmall/database";
import { notify } from "@/lib/notify";
import { formatPHDate, toPHDateInput } from "@/lib/ph-date";
import { documentCheck, type TenantDocument } from "@/lib/tenant-onboarding";

/** Days before the end date when the owner and the office are reminded; 0 is the last day, -1 the day after. */
const REMIND_AT = [30, 7, 0, -1];

/**
 * Daily: reminds tenants (and the mall office) when a business permit they
 * uploaded is about to end or has just ended. Run from the leasing cron.
 */
export async function runPermitReminders(now = new Date()) {
  const today = toPHDateInput(now);
  const tenants = await prisma.tenant.findMany({
    where: { status: { notIn: ["PAST", "REJECTED"] } },
    select: { id: true, userId: true, shopName: true, documents: true },
  });
  let sent = 0;
  for (const t of tenants) {
    const docs = Array.isArray(t.documents) ? (t.documents as TenantDocument[]) : [];
    const c = documentCheck(docs, today);
    if (!c.expiresOn || c.permitDays === null || !REMIND_AT.includes(c.permitDays)) continue;
    const date = formatPHDate(`${c.expiresOn}T00:00:00+08:00`);
    const when = c.permitDays < 0 ? `expired on ${date}` : c.permitDays === 0 ? "expires today" : `expires on ${date}`;
    const shop = t.shopName || "Your shop";
    await notify("EXPIRING_CONTRACTS", {
      recipients: [t.userId],
      title: c.permitDays < 0 ? "Business permit expired" : "Business permit expiring",
      message: `The business permit of ${shop} ${when}. Upload the renewed permit in Documents.`,
      link: "/tenantdashboard/documents",
      dedupeHours: 20,
    });
    await notify("EXPIRING_CONTRACTS", {
      roles: ["ADMIN"],
      title: `Business permit: ${shop}`,
      message: `The business permit of ${shop} ${when}.`,
      link: "/admindashboard/tenant-monitoring",
      dedupeHours: 20,
    });
    sent++;
  }
  return { checked: tenants.length, reminded: sent };
}
