"use server";

import { logSpace } from "@/lib/space-log-server";
import { systemNow } from "@/lib/clock";
import { syncClock } from "@/lib/clock-server";
import { formatPHDate } from "@/lib/ph-date";
import { auditChanges, auditFacts } from "@/lib/audit";
import { auditEntry, audited } from "@/lib/audit-server";
import { currentAccount } from "@/lib/auth-server";
import { listPublicShops, ownShop, shopKey, shopOfLease, shopRef, type Shop } from "@/lib/shops";
import { resolveWorkspace } from "@/lib/workspace-server";
import { holds, requireAccount, requireStaffAny, requireStore, requireTenantRecord, worksFor } from "@/lib/action-guard";
import { prisma } from "@srmall/database";
import { revalidatePath } from "next/cache";
import { destroyFile } from "@/lib/upload-server";
import { cleanCategory } from "@/lib/shop-categories";

const PRIORITY_RANK: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

/** Default banner first, then High → Medium → Low, then newest start date. */
function sortAds<T extends { isDefault?: boolean; priority?: string; startDate: Date | string }>(ads: T[]): T[] {
  return [...ads].sort(
    (a, b) =>
      Number(!!b.isDefault) - Number(!!a.isDefault) ||
      (PRIORITY_RANK[a.priority || "MEDIUM"] ?? 1) - (PRIORITY_RANK[b.priority || "MEDIUM"] ?? 1) ||
      new Date(b.startDate).getTime() - new Date(a.startDate).getTime(),
  );
}

// ─── ADMIN: MALL-WIDE ADS (HERO CAROUSEL) ───────────────────────────────────

const SHOP_ON_PROMO = {
  id: true,
  shopName: true,
  logoUrl: true,
  leases: { where: { status: "ACTIVE" }, orderBy: { startDate: "asc" }, select: { unitId: true } },
} as const;

/** A promo posted by a unit shop shows that shop's name, unit and logo. */
function withShopDetails<T extends { tenant: any; shop?: { id: string; shopName: string; logoUrl: string | null; leases: { unitId: string }[] } | null }>(
  promos: T[],
) {
  return promos.map(({ shop, ...p }) =>
    shop
      ? {
          ...p,
          tenant: {
            ...p.tenant,
            id: shop.id,
            shopName: shop.shopName || p.tenant?.shopName,
            unitId: shop.leases.map((l) => l.unitId).join(", ") || p.tenant?.unitId,
            logoUrl: shop.logoUrl,
          },
        }
      : p,
  );
}

/** Hides promos of a unit shop that isn't listed (no name yet, or its lease ended). */
async function onlyListedShops<T extends { shop?: { id: string } | null }>(promos: T[]) {
  if (!promos.some((p) => p.shop)) return promos;
  const listed = new Set((await listPublicShops()).map((s) => s.id));
  return promos.filter((p) => !p.shop || listed.has(p.shop.id));
}

/** Store staff may only act for the shop of the space they work in. */
async function staffMayUse(staffLeaseId: string | undefined, shop: Shop) {
  if (!staffLeaseId) return true;
  const lease = await prisma.lease.findUnique({ where: { id: staffLeaseId }, select: { shopId: true, status: true } });
  return lease?.status === "ACTIVE" && lease.shopId === shopKey(shop);
}

export async function createMallAd(data: {
  title: string;
  description?: string;
  imageUrl: string;
  linkUrl: string;
  priority: "HIGH" | "MEDIUM" | "LOW";
  startDate: Date;
  endDate: Date;
  adminId: string;
  storageKey?: string | null;
}) {
  try {
    const staff = await requireStaffAny("ads");
    console.log("[ADS_ACTION]: Attempting to create Mall Ad with data:", {
      ...data,
      adminId: data.adminId,
    });

    let validAdminId = data.adminId;
    const userExists = await prisma.user.findUnique({ where: { id: data.adminId } });
    
    if (!userExists) {
      const fallbackAdmin = await prisma.user.findFirst({ where: { role: "ADMIN" } });
      if (fallbackAdmin) {
        validAdminId = fallbackAdmin.id;
        console.warn(`[ADS_ACTION]: Provided adminId ${data.adminId} not found. Using fallback admin: ${validAdminId}`);
      } else {
        throw new Error("No valid ADMIN user found in the database. Please ensure your user record is synced to the database.");
      }
    }

    // Using any cast to bypass stale generated client types while dev server holds files
    // Using any cast to ensure compatibility with all client versions
    const add = (prisma as any).mallAd.create({
      data: {
        title: data.title,
        description: data.description || "",
        imageUrl: data.imageUrl,
        linkUrl: data.linkUrl || "/",
        priority: data.priority,
        startDate: data.startDate,
        endDate: data.endDate,
        adminId: validAdminId,
        storageKey: data.storageKey || null,
        isGlobal: true,
      },
    });
    const ad: any = await audited(
      staff.id,
      {
        area: "ADS",
        action: "CREATED",
        summary: `Added the mall ad "${data.title}"`,
        changes: auditFacts("after", [
          ["Priority", data.priority],
          ["Starts", formatPHDate(data.startDate)],
          ["Ends", formatPHDate(data.endDate)],
        ]),
      },
      add,
    );
    console.log("[ADS_ACTION]: Mall Ad created successfully:", ad.id);

    revalidatePath("/admindashboard/ad-scheduler");
    revalidatePath("/");
    return { success: true, ad };
  } catch (error: any) {
    console.error("[CREATE_MALL_AD_ERROR]:", error);
    return {
      success: false,
      error: error?.message || "Internal server error occurred.",
    };
  }
}

async function findAllMallAds() {
  return sortAds(await (prisma as any).mallAd.findMany({
    where: {
      isGlobal: true,
    },
  }));
}

// Debug function to get all ads (Admin use)
export async function getAllMallAds() {
  try {
    return await findAllMallAds();
  } catch (error) {
    console.error("[GET_ALL_MALL_ADS_ERROR]:", error);
    return [];
  }
}

export async function getActiveMallAds() {
  try {
    await syncClock();
    const now = systemNow();
    return sortAds(await (prisma as any).mallAd.findMany({
      where: {
        OR: [
          { isDefault: true },
          {
            startDate: { lte: now },
            endDate: { gte: now },
          },
        ],
        isGlobal: true,
      },
    }));
  } catch (error) {
    console.error("[GET_ACTIVE_MALL_ADS_ERROR]:", error);
    return [];
  }
}

// New function to get all ads for public view (including admin ads)
export async function getAllActiveMallAds() {
  try {
    await syncClock();
    const now = systemNow();
    return sortAds(await (prisma as any).mallAd.findMany({
      where: {
        OR: [
          { isDefault: true },
          {
            startDate: { lte: now },
            endDate: { gte: now },
          },
        ],
      },
    }));
  } catch (error) {
    console.error("[GET_ALL_ACTIVE_MALL_ADS_ERROR]:", error);
    return [];
  }
}

// ─── TENANT: SHOP-SPECIFIC PROMOS (APPROVAL PIPELINE) ─────────────────────

export async function createTenantPromo(data: {
  tenantId: string;
  /** The shop the promo is for; omit (or pass the tenant id) for the main shop. */
  shopId?: string;
  title: string;
  description?: string;
  promoImage?: string;
  promoVideo?: string;
  category: string;
  startDate: Date;
  endDate: Date;
  mediaType: "IMAGE" | "VIDEO";
  storageKey?: string;
}) {
  try {
    const account = await requireTenantRecord(data.tenantId, { sections: ["ads"] });
    const shop = await ownShop(data.tenantId, data.shopId || data.tenantId);
    if (!shop || !(await staffMayUse(account.tenantStaff?.leaseId, shop))) {
      return { success: false, error: "You can only post promos for your own shop." };
    }
    console.log(
      "[PROMO_ACTION]: Attempting to create Tenant Promo for tenant:",
      data.tenantId,
    );
    // Using any cast to bypass stale generated client types
    const promo = await (prisma.tenantPromo as any).create({
      data: {
        title: data.title,
        description: data.description,
        promoImage: data.promoImage || null,
        promoVideo: data.promoVideo || null,
        category: cleanCategory(data.category, "Others"),
        startDate: data.startDate,
        endDate: data.endDate,
        tenantId: data.tenantId,
        shopId: shop.isMain ? null : shop.id,
        mediaType: data.mediaType,
        status: "PENDING",
        storageKey: data.storageKey,
      },
      include: {
        tenant: true,
      },
    });

    await logSpace({
      section: "STORE_ADS",
      action: "CREATED",
      summary: `Submitted the promo "${promo.title}"`,
      shop: { tenantId: promo.tenantId, shopId: promo.shopId },
    });

    // ── Notify Admins (preferences + channels honoured) ──
    const { notify } = await import("@/lib/notify");
    await notify("AD_SUBMISSION_RECEIVED", {
      title: "New Promo Submission",
      message: `Merchant ${shop.shopName || promo.tenant.shopName} submitted "${promo.title}" (${promo.category}) running ${new Date(
        promo.startDate,
      ).toLocaleDateString()} to ${new Date(promo.endDate).toLocaleDateString()}. It is queued for review.`,
      link: "/admindashboard/ad-scheduler",
    });

    revalidatePath("/tenantdashboard/ad-promo-manager");
    revalidatePath("/admindashboard/ad-scheduler");
    return { success: true, promo };
  } catch (error: any) {
    console.error("[CREATE_PROMO_ERROR]:", error);
    return { success: false, error: error.message || "Failed to create promo" };
  }
}

export async function updatePromoStatus(
  promoId: string,
  status: "APPROVED" | "REJECTED",
  reason?: string,
) {
  try {
    const staff = await requireStaffAny("ads");
    const before = await (prisma as any).tenantPromo.findUnique({
      where: { id: promoId },
      select: { status: true, title: true, tenant: { select: { shopName: true } } },
    });
    const takenDown = status === "REJECTED" && before?.status === "APPROVED";
    const note = reason?.trim();
    const save = (prisma as any).tenantPromo.update({
      where: { id: promoId },
      data: { status },
      include: {
        tenant: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
                name: true,
              },
            },
          },
        },
      },
    });
    const verb = status === "APPROVED" ? "Approved" : takenDown ? "Took down" : "Rejected";
    const promo: any =
      before && before.status !== status
        ? await audited(
            staff.id,
            {
              area: "ADS",
              action: status === "APPROVED" ? "APPROVED" : "REJECTED",
              targetId: promoId,
              summary: `${verb} the promo "${before.title}" of ${before.tenant?.shopName || "a shop"}`,
              reason: note,
            },
            save,
          )
        : await save;

    // ⚡ In-app alert for the decision, then the bespoke email only if the
    // tenant has the EMAIL channel enabled for this alert.
    const tenantUserId = promo.tenant?.user?.id;
    const isApproved = status === "APPROVED";

    if (tenantUserId) {
      const { notify, resolveChannels } = await import("@/lib/notify");

      await notify("AD_DECISION", {
        recipients: [tenantUserId],
        shopId: promo.shopId ?? promo.tenantId,
        title: isApproved ? "Promo Approved" : takenDown ? "Promo Taken Down" : "Promo Rejected",
        message: isApproved
          ? `"${promo.title}" was approved and is live or scheduled for its start date.`
          : takenDown
            ? `"${promo.title}" was removed from the site by the mall office.${note ? ` Reason: ${note}` : ""}`
            : `"${promo.title}" wasn't approved.${note ? ` Reason: ${note}` : " It didn't meet the campaign guidelines."}`,
        link: "/tenantdashboard/ad-promo-manager",
        email: false,
      });

      const prefs = await resolveChannels("AD_DECISION", [tenantUserId]);
      const wantsEmail =
        prefs[tenantUserId]?.enabled &&
        prefs[tenantUserId]?.channels.includes("EMAIL");

      if (wantsEmail && promo.tenant?.user?.email) {
        try {
          const { sendMallEmail } = await import("@/lib/mall-email");
          const outcome = isApproved ? "approved" : takenDown ? "taken down" : "rejected";
          await sendMallEmail(promo.tenant.user.email, `Your promo was ${outcome}`, {
            eyebrow: "Ad and promo decision",
            title: `Your promo was ${outcome}`,
            message: isApproved
              ? "It is now live, or scheduled for its start date."
              : takenDown
                ? "The mall office removed it from the site."
                : "The mall office did not approve it.",
            details: [["Promo", promo.title]],
            note: isApproved ? null : { label: "Reason", text: note },
            link: "/tenantdashboard/ad-promo-manager",
            ctaLabel: "View my promos",
          });
        } catch (err) {
          console.error("Failed to send promo status update email:", err);
        }
      }
    }

    revalidatePath("/admindashboard/ad-scheduler");
    revalidatePath("/tenantdashboard/ad-promo-manager");
    revalidatePath("/");
    return { success: true };
  } catch (error) {
    console.error("[UPDATE_PROMO_STATUS_ERROR]:", error);
    return { success: false, error: "Couldn't update the promo" };
  }
}

async function findLivePromos() {
  return (prisma as any).tenantPromo.findMany({
    where: { status: "APPROVED", endDate: { gte: systemNow() } },
    include: { tenant: { select: { shopName: true, unitId: true } }, shop: { select: SHOP_ON_PROMO } },
    orderBy: { startDate: "asc" },
  }).then(withShopDetails);
}

async function findPromoHistory() {
  const now = systemNow();
  return (prisma as any).tenantPromo.findMany({
    where: {
      OR: [
        { status: "REJECTED" },
        { status: "APPROVED", endDate: { lt: now } },
      ],
    },
    include: { tenant: { select: { shopName: true, unitId: true } }, shop: { select: SHOP_ON_PROMO } },
    orderBy: { endDate: "desc" },
    take: 100,
  }).then(withShopDetails);
}

async function findPendingPromos() {
  return (prisma as any).tenantPromo.findMany({
    where: { status: "PENDING" },
    include: { tenant: true, shop: { select: SHOP_ON_PROMO } },
    orderBy: { createdAt: "desc" },
  }).then(withShopDetails);
}

/**
 * Ad Scheduler: every list in one answer. It fails as a whole, so a refresh
 * never shows a list as empty by mistake.
 */
export async function getAdSchedulerAction() {
  try {
    await requireStaffAny("ads");
    const [mallAds, pending, live, history] = await Promise.all([
      findAllMallAds(),
      findPendingPromos(),
      findLivePromos(),
      findPromoHistory(),
    ]);
    return { success: true as const, data: { mallAds, pending, live, history } };
  } catch (error) {
    console.error("[GET_AD_SCHEDULER_ERROR]:", error);
    return { success: false as const };
  }
}

/** Approved tenant promos that haven't ended (live now or scheduled). */
export async function getLivePromosAction() {
  try {
    await requireStaffAny("ads");
    return await findLivePromos();
  } catch (error) {
    console.error("[GET_LIVE_PROMOS_ERROR]:", error);
    return [];
  }
}

/** Ended or rejected promos, newest first, read-only audit history. */
export async function getPromoHistoryAction() {
  try {
    await requireStaffAny("ads");
    return await findPromoHistory();
  } catch (error) {
    console.error("[GET_PROMO_HISTORY_ERROR]:", error);
    return [];
  }
}

export async function getPendingPromos() {
  try {
    await requireStaffAny("ads");
    return await findPendingPromos();
  } catch (error) {
    return [];
  }
}

export async function getActivePromos(category?: string) {
  try {
    await syncClock();
    const now = systemNow();
    return await (prisma as any).tenantPromo.findMany({
      where: {
        status: "APPROVED",
        startDate: { lte: now },
        endDate: { gte: now },
        category: category || undefined,
      },
      orderBy: { startDate: "desc" },
    });
  } catch (error) {
    return [];
  }
}

export async function deletePromo(id: string, _userId?: string) {
  try {
    const account = await requireAccount();
    const promo = await (prisma.tenantPromo as any).findUnique({
      where: { id },
      include: { tenant: { select: { userId: true, shopName: true } } },
    });
    if (!promo) return { success: false, error: "This promotion no longer exists." };
    // A tenant can only delete their own campaigns.
    if (!holds(account, "ads") && !worksFor(account, promo.tenant?.userId, "ads")) {
      return { success: false, error: "You can only delete your own promotions." };
    }
    if (promo?.storageKey) {
      // The key was saved from the tenant's browser: promo media only.
      await destroyFile(promo.storageKey, ["tenant-promos"]);
    }

    // Mall staff go in the mall's audit log, the shop's own people in the space's activity log.
    const entry =
      account.type === "ADMIN"
        ? await auditEntry(account.id, {
            area: "ADS",
            action: "DELETED",
            targetId: id,
            summary: `Deleted the promo "${promo.title}" of ${promo.tenant?.shopName || "a shop"}`,
          })
        : null;
    await prisma.$transaction([
      prisma.tenantPromo.delete({ where: { id } }),
      ...(entry ? [prisma.auditLog.create({ data: entry })] : []),
    ]);
    await logSpace({
      section: "STORE_ADS",
      action: "DELETED",
      summary: `Deleted the promo "${promo.title}"`,
      shop: { tenantId: promo.tenantId, shopId: promo.shopId },
    });
    revalidatePath("/tenantdashboard/ad-promo-manager");
    revalidatePath("/");
    return { success: true };
  } catch (error) {
    console.error("[DELETE_PROMO_ERROR]:", error);
    return { success: false, error: "Couldn't delete the promotion." };
  }
}

export async function updateMallAd(
  id: string,
  data: {
    title?: string;
    description?: string;
    imageUrl?: string;
    linkUrl?: string;
    priority?: "HIGH" | "MEDIUM" | "LOW";
    startDate?: Date;
    endDate?: Date;
    storageKey?: string | null;
  },
) {
  try {
    const staff = await requireStaffAny("ads");
    const existing = await (prisma.mallAd as any).findUnique({ where: { id } });
    const updateData: any = { ...data };
    
    // Default ads always maintain far-future end date so they never expire
    if (existing?.isDefault) {
      updateData.isDefault = true;
      if (!updateData.endDate || new Date(updateData.endDate) < systemNow()) {
        updateData.endDate = new Date("2099-12-31T23:59:59.000Z");
      }
    }

    const day = (value: unknown) => (value ? formatPHDate(value as Date) : null);
    const changes = auditChanges([
      ["Title", existing?.title, updateData.title ?? existing?.title],
      ["Description", existing?.description, updateData.description ?? existing?.description],
      ["Link", existing?.linkUrl, updateData.linkUrl ?? existing?.linkUrl],
      ["Priority", existing?.priority, updateData.priority ?? existing?.priority],
      ["Starts", day(existing?.startDate), day(updateData.startDate ?? existing?.startDate)],
      ["Ends", day(existing?.endDate), day(updateData.endDate ?? existing?.endDate)],
      ["Picture or video", "As before", updateData.imageUrl && updateData.imageUrl !== existing?.imageUrl ? "Replaced" : "As before"],
    ]);
    const save = (prisma.mallAd as any).update({
      where: { id },
      data: updateData,
    });
    const ad: any = changes.length
      ? await audited(
          staff.id,
          { area: "ADS", action: "CHANGED", targetId: id, summary: `Changed the mall ad "${existing?.title || "Untitled"}"`, changes },
          save,
        )
      : await save;

    revalidatePath("/admindashboard/ad-scheduler");
    revalidatePath("/");
    return { success: true, ad };
  } catch (error: any) {
    console.error("[UPDATE_MALL_AD_ERROR]:", error);
    return {
      success: false,
      error: error?.message || "Database transaction failed",
    };
  }
}

export async function deleteMallAd(id: string) {
  try {
    const staff = await requireStaffAny("ads");
    const ad = await (prisma.mallAd as any).findUnique({ where: { id } });
    if (!ad) {
      return { success: false, error: "Ad not found." };
    }

    // Protection: default ads cannot be deleted
    if (ad.isDefault) {
      return { success: false, error: "Default mall banners cannot be deleted." };
    }

    if (ad.storageKey) {
      await destroyFile(ad.storageKey);
    }

    const entry = await auditEntry(staff.id, { area: "ADS", action: "DELETED", targetId: id, summary: `Deleted the mall ad "${ad.title}"` });
    await prisma.$transaction([prisma.mallAd.delete({ where: { id } }), prisma.auditLog.create({ data: entry })]);

    revalidatePath("/admindashboard/ad-scheduler");
    revalidatePath("/");
    return { success: true };
  } catch (error) {
    console.error("[DELETE_MALL_AD_ERROR]:", error);
    return { success: false, error: "Failed to delete ad" };
  }
}

export async function getTenantByUserId(userId: string) {
  try {
    await requireStore(userId, { sections: ["ads"], staff: ["ads"] });
    const tenant = await prisma.tenant.findUnique({
      where: { userId },
    });
    if (!tenant) return null;
    // The shop of the space chosen in the workspace menu.
    let shopId = tenant.id;
    const account = await currentAccount();
    if (account?.type === "TENANT") {
      const { lease } = await resolveWorkspace(tenant.id, account.tenantStaff?.leaseId);
      if (account.tenantStaff && !lease) return null;
      shopId = (await shopOfLease(tenant.id, lease))?.id ?? tenant.id;
    }
    return { ...tenant, shopId };
  } catch (error) {
    console.error("[GET_TENANT_BY_USER_ID_ERROR]:", error);
    return null;
  }
}

export async function getPromosByTenant(tenantId: string, shopId?: string) {
  try {
    const account = await requireTenantRecord(tenantId, { sections: ["ads"], staff: ["ads"] });
    // Tenants see one shop's promos at a time; mall staff may ask for them all.
    let shopFilter: { shopId?: string | null } = {};
    if (account.type === "TENANT") {
      const shop = await ownShop(tenantId, shopId || tenantId);
      if (!shop || !(await staffMayUse(account.tenantStaff?.leaseId, shop))) return [];
      shopFilter = { shopId: shop.isMain ? null : shop.id };
    }
    return await (prisma as any).tenantPromo.findMany({
      where: { tenantId, ...shopFilter },
      orderBy: { createdAt: "desc" },
    });
  } catch (error) {
    return [];
  }
}

export async function updateTenantPromoStatus(
  id: string,
  status: "APPROVED" | "REJECTED",
) {
  try {
    const staff = await requireStaffAny("ads");
    const before = await prisma.tenantPromo.findUnique({ where: { id }, select: { status: true, title: true } });
    const save = (prisma as any).tenantPromo.update({
      where: { id },
      data: { status },
    });
    if (before && before.status !== status) {
      await audited(
        staff.id,
        {
          area: "ADS",
          action: status === "APPROVED" ? "APPROVED" : "REJECTED",
          targetId: id,
          summary: `${status === "APPROVED" ? "Approved" : "Rejected"} the promo "${before.title}"`,
        },
        save,
      );
    } else await save;

    // Revalidate the cache for public view and admin scheduler
    revalidatePath("/");
    revalidatePath("/admindashboard/ad-scheduler");

    return { success: true };
  } catch (error) {
    console.error("[UPDATE_TENANT_PROMO_STATUS_ERROR]:", error);
    return { success: false, error: "Failed to update promo status" };
  }
}

export async function deleteTenantPromo(id: string) {
  try {
    const staff = await requireStaffAny("ads");
    const promo = await (prisma.tenantPromo as any).findUnique({
      where: { id },
      include: { tenant: { select: { shopName: true } } },
    });
    if (promo?.storageKey) {
      // The key was saved from the tenant's browser: promo media only.
      await destroyFile(promo.storageKey, ["tenant-promos"]);
    }

    const entry = await auditEntry(staff.id, {
      area: "ADS",
      action: "DELETED",
      targetId: id,
      summary: `Deleted the promo "${promo?.title}" of ${promo?.tenant?.shopName || "a shop"}`,
    });
    await prisma.$transaction([prisma.tenantPromo.delete({ where: { id } }), prisma.auditLog.create({ data: entry })]);

    revalidatePath("/tenantdashboard/ad-promo-manager");
    revalidatePath("/admindashboard/ad-scheduler");
    return { success: true };
  } catch (error) {
    console.error("[DELETE_TENANT_PROMO_ERROR]:", error);
    return { success: false, error: "Failed to delete promo" };
  }
}

export async function getApprovedTenantPromos() {
  try {
    await syncClock();
    const now = systemNow();
    return await (prisma as any).tenantPromo.findMany({
      where: {
        status: "APPROVED",
        startDate: { lte: now },
        endDate: { gte: now },
      },
      include: {
        tenant: {
          select: {
            id: true,
            shopName: true,
            unitId: true,
            logoUrl: true,
            user: { select: { name: true } },
          },
        },
        shop: { select: SHOP_ON_PROMO },
      },
      orderBy: { createdAt: "desc" },
    }).then(onlyListedShops).then(withShopDetails);
  } catch (error) {
    console.error("[GET_APPROVED_TENANT_PROMOS_ERROR]:", error);
    return [];
  }
}

/** A shop's approved promos that are running now (shop page "Current promos"). */
export async function getShopActivePromosAction(tenantId: string) {
  try {
    if (!tenantId) return [];
    await syncClock();
    const now = systemNow();
    return await (prisma as any).tenantPromo.findMany({
      where: {
        ...(await shopRef(tenantId)),
        status: "APPROVED",
        startDate: { lte: now },
        endDate: { gte: now },
      },
      select: { id: true, title: true, description: true, category: true, mediaType: true, promoImage: true, promoVideo: true, startDate: true, endDate: true },
      orderBy: { startDate: "desc" },
    });
  } catch (error) {
    console.error("[GET_SHOP_ACTIVE_PROMOS_ERROR]:", error);
    return [];
  }
}
