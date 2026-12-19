/**
 * Server-only contract helpers: making one and the "ending soon" reminders.
 * Nothing here checks who is asking, so callers must do that first.
 */
import { randomBytes } from "crypto";
import { prisma, type Prisma } from "@srmall/database";
import { CONTRACT_NOTICE_DAYS, contractTerms, type ContractDetails } from "@/lib/contracts";
import { addDays, daysUntil } from "@/lib/leasing";
import { notify } from "@/lib/notify";
import { formatPHDate } from "@/lib/ph-date";
import { systemNow } from "@/lib/clock";

type Tx = Prisma.TransactionClient;

function contractNumber(now = systemNow()) {
  const ymd = new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");
  return `CON-${ymd}-${randomBytes(3).toString("hex").toUpperCase()}`;
}

/** Save a contract with the parties and wording as they read today. */
export async function createContract(
  tx: Tx,
  c: {
    leaseId: string;
    startDate: Date;
    endDate: Date;
    months: number;
    monthlyRent: number;
    deposit: number;
    graceDays: number;
    createdByName: string | null;
  },
) {
  const lease = await tx.lease.findUniqueOrThrow({
    where: { id: c.leaseId },
    select: {
      unitId: true,
      shop: { select: { shopName: true } },
      tenant: {
        select: {
          shopName: true,
          companyName: true,
          businessAddress: true,
          phone: true,
          user: { select: { name: true, email: true } },
        },
      },
    },
  });
  const slot = await tx.areaSlot.findUnique({ where: { unit_id: lease.unitId }, select: { floor: true, sqm_size: true } });
  const { graceDays, createdByName, ...saved } = c;
  const details: ContractDetails = {
    shopName: lease.shop?.shopName || lease.tenant.shopName || "New shop",
    companyName: lease.tenant.companyName,
    ownerName: lease.tenant.user.name,
    address: lease.tenant.businessAddress,
    email: lease.tenant.user.email,
    phone: lease.tenant.phone,
    floor: slot?.floor ?? null,
    sqm: slot?.sqm_size ?? null,
    terms: contractTerms({ ...saved, unitId: lease.unitId, graceDays }),
  };
  return tx.contract.create({
    data: { ...saved, contractNumber: contractNumber(), unitId: lease.unitId, details, createdByName },
    select: { id: true, contractNumber: true, unitId: true, startDate: true, endDate: true },
  });
}

/**
 * Remind the tenant and staff that a contract is nearly over and no new one
 * follows it. Each reminder is sent once. Part of the daily renewal sweep.
 */
export async function sendContractReminders(now: Date = systemNow()) {
  const marks = [...CONTRACT_NOTICE_DAYS].sort((a, b) => a - b);
  const ending = await prisma.contract.findMany({
    where: {
      cancelledAt: null,
      endDate: { gt: now, lte: addDays(now, marks[marks.length - 1] + 1) },
      lease: { status: "ACTIVE" },
    },
    include: {
      lease: {
        select: {
          tenant: { select: { shopName: true, userId: true } },
          contracts: { where: { cancelledAt: null }, select: { endDate: true } },
        },
      },
    },
  });

  let sent = 0;
  for (const contract of ending) {
    // Already renewed: a later contract takes over.
    if (contract.lease.contracts.some((other) => other.endDate > contract.endDate)) continue;
    const days = daysUntil(contract.endDate, now);
    const mark = marks.find((m) => days <= m);
    if (mark === undefined || contract.noticesSent.includes(`END_${mark}`)) continue;
    // Larger marks that were skipped (the job didn't run) count as sent.
    const done = new Set([...contract.noticesSent, ...marks.filter((m) => m >= mark).map((m) => `END_${m}`)]);
    await prisma.contract.update({ where: { id: contract.id }, data: { noticesSent: [...done] } });

    const lastDay = formatPHDate(addDays(contract.endDate, -1));
    const { shopName, userId } = contract.lease.tenant;
    await notify("EXPIRING_CONTRACTS", {
      recipients: [userId],
      unitId: contract.unitId,
      title: `Contract ending: Unit ${contract.unitId}`,
      message: `Your contract for Unit ${contract.unitId} ends ${lastDay}. Contact the mall office to sign a new one.`,
      link: "/tenantdashboard/rent-a-space",
    });
    await notify("EXPIRING_CONTRACTS", {
      roles: ["ADMIN"],
      title: `Contract ending: Unit ${contract.unitId}`,
      message: `The contract of ${shopName || "New shop"} (${contract.contractNumber}) ends ${lastDay}. No new contract follows it yet.`,
      link: "/admindashboard/renewals",
      email: false,
    });
    sent++;
  }
  return sent;
}
