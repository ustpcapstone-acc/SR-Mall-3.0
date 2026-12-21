"use server";

import { storefrontChanges, type StorefrontAfter, type StorefrontBefore } from "@/lib/space-log";
import { logSpace } from "@/lib/space-log-server";
import { auditChanges, auditFacts } from "@/lib/audit";
import { auditEntry, audited, recordAudit } from "@/lib/audit-server";
import { peso } from "@/lib/leasing";
import { requireStaffAny, requireStore, requireTenantSelf } from "@/lib/action-guard";
import { isListed } from "@/lib/products";
import { keepNewerStock } from "@/lib/shop-orders";
import { cleanPostSales } from "@/lib/post-sales";
import { prisma } from "@srmall/database";
import { cleanCategory } from "@/lib/shop-categories";
import bcrypt from "bcryptjs";
import { safeUserSelect } from "@/lib/user-select";
import { CUSTOMER_ROLES, REAPPLY_STATUSES, cleanEmail, officeRegisterProblem } from "@/lib/account-roles";
import { cancelInvitations, findAccountByEmail, releaseEndedStaff } from "@/lib/account-roles-server";
import { DigitalStorefront } from "@/types/storefront";
import { revalidatePath } from "next/cache";
import { occupySlot } from "./space-slot";
import { after } from "next/server";
import { notify } from "@/lib/notify";
import { sameShopName } from "@/lib/shop-name";
import { recordTenantExit } from "@/lib/tenant-history";
import { listFloors } from "@/lib/floors-server";
import { PAGE_SIZE, clampPage, likeText } from "@/lib/paging";
import { buildTenantReport, type ReportFilter } from "@/lib/tenant-report";
import { findShop, listPublicShops, ownShop, shopKey, shopOfLease, type Shop } from "@/lib/shops";
import { resolveWorkspace } from "@/lib/workspace-server";
import { AccessDenied, forgetAccount, type Account } from "@/lib/auth-server";
import { documentCheck, type TenantDocument } from "@/lib/tenant-onboarding";
import { detailsMissing } from "@/lib/unverified-tenant-server";
import { askIncomingTenants } from "@/lib/incoming-documents-server";
import { approvedUnitOf, approvedUnits, giveChosenUnit } from "@/lib/approved-unit-server";
import { toPHDateInput } from "@/lib/ph-date";
import { systemNow } from "@/lib/clock";

/** A shop in the shape the pages use. */
const toStorefront = (s: Shop) =>
  ({
    id: s.id,
    tenant_id: s.tenantId,
    shop_name: s.shopName,
    verified: s.status === "ACTIVE",
    unit_id: s.unitId,
    is_open: s.isOpen,
    description: s.description,
    logo_url: s.logoUrl,
    gallery_urls: s.galleryUrls,
    products: s.products as any,
    post_sales: s.postSales as any,
    category: s.category,
  }) as DigitalStorefront;

/**
 * The shop the signed-in tenant (or their staff) is working in: the one for the
 * space chosen in the workspace menu. Mall staff get the tenant's main shop.
 */
async function workspaceShop(account: Account, tenant: { id: string }) {
  if (account.type !== "TENANT") return shopOfLease(tenant.id, null);
  const { lease } = await resolveWorkspace(tenant.id, account.tenantStaff?.leaseId);
  // Staff only ever work in their own space.
  if (account.tenantStaff && !lease) return null;
  return shopOfLease(tenant.id, lease);
}

/**
 * Updates or creates a tenant's digital storefront profile.
 * Ensure the userId is valid and linked to a user with the TENANT role.
 */
export async function updateStorefrontAction(
  userId: string,
  profile: Partial<DigitalStorefront>,
) {
  try {
    const account = await requireStore(userId, { sections: ["storefront"], staff: ["tenant_monitoring"] });
    const mallStaff = account.type === "ADMIN";
    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      return {
        success: false,
        error: "User context not found. Please log in again.",
      };
    }

    // Clean product stock / status (whole number ≥ 0 or blank; known status).
    if (Array.isArray(profile.products)) {
      profile = {
        ...profile,
        products: profile.products.map((p: any) => {
          const n = p?.stock === "" || p?.stock == null ? null : Math.floor(Number(p.stock));
          return {
            ...p,
            category: p?.category ? cleanCategory(p.category, "Others") : "",
            stock: n !== null && Number.isFinite(n) && n >= 0 ? Math.min(n, 1_000_000) : null,
            status: ["AVAILABLE", "OUT_OF_STOCK", "HIDDEN"].includes(p?.status) ? p.status : "AVAILABLE",
          };
        }),
      };
    }

    if (Array.isArray(profile.post_sales)) profile = { ...profile, post_sales: cleanPostSales(profile.post_sales as any[]) as any };

    if (profile.category !== undefined) profile = { ...profile, category: cleanCategory(profile.category, "Others") };

    // Save to the shop the page loaded (profile.id), not whatever the workspace
    // menu says now: another tab may have switched spaces meanwhile.
    const main = await prisma.tenant.findUnique({ where: { userId } });
    /** Products whose stock an order changed while this page was open. */
    let stockKept: string[] = [];
    let before: StorefrontBefore | null = null;
    let shop: { tenantId: string; shopId: string | null } | undefined;
    const logSave = async () => {
      const changes = before ? storefrontChanges(before, profile as StorefrontAfter) : [];
      if (changes.length) await logSpace({ section: "STORE_STOREFRONT", action: "CHANGED", summary: `Edited the storefront (${changes.length} change${changes.length === 1 ? "" : "s"})`, changes, shop });
    };
    if (main) {
      const target = await ownShop(main.id, profile.id || main.id);
      if (!target) return { success: false, error: "That shop isn't linked to this account. Reload the page." };
      before = target;
      shop = { tenantId: main.id, shopId: shopKey(target) };
      // An order may have taken pieces off the stock while the page was open: the newer count wins.
      if (Array.isArray(profile.products)) {
        const kept = keepNewerStock(profile.products as any[], Array.isArray(target.products) ? (target.products as any[]) : []);
        profile = { ...profile, products: kept.products as any };
        stockKept = kept.names;
      }
      if (account.tenantStaff) {
        const lease = await prisma.lease.findUnique({
          where: { id: account.tenantStaff.leaseId },
          select: { shopId: true, status: true },
        });
        if (lease?.status !== "ACTIVE" || lease.shopId !== shopKey(target)) {
          return { success: false, error: "You can only edit the shop of your own space." };
        }
      }
      if (!target.isMain) {
        const name = profile.shop_name?.trim();
        if (profile.shop_name !== undefined && !name) return { success: false, error: "Give this shop a name." };
        await prisma.unitShop.update({
          where: { id: target.id },
          data: {
            shopName: name,
            isOpen: profile.is_open,
            description: profile.description,
            logoUrl: profile.logo_url,
            galleryUrls: profile.gallery_urls,
            products: profile.products as any,
            postSales: profile.post_sales as any,
            category: profile.category,
          },
        });
        await logSave();
        revalidatePath("/tenantdashboard/digital-storefront");
        revalidatePath("/");
        return { success: true, data: toStorefront((await ownShop(main.id, target.id))!), stockKept };
      }
    }

    const tenant = await prisma.tenant.upsert({
      where: { userId },
      update: {
        shopName: profile.shop_name,
        // Units are assigned by the mall office, never from the shop editor.
        // (A shop with several units shows them as a list: never save that back.)
        unitId: mallStaff && !profile.unit_id?.includes(",") ? profile.unit_id : undefined,
        isOpen: profile.is_open,
        description: profile.description,
        logoUrl: profile.logo_url,
        galleryUrls: profile.gallery_urls,
        products: profile.products as any,
        postSales: profile.post_sales as any,
        category: profile.category,
      },
      create: {
        userId,
        shopName: profile.shop_name || "Untitled Shop",
        unitId: (mallStaff && profile.unit_id) || "PENDING",
        isOpen: profile.is_open ?? true,
        description: profile.description || "",
        logoUrl: profile.logo_url,
        galleryUrls: profile.gallery_urls || [],
        products: (profile.products || []) as any,
        postSales: (profile.post_sales || []) as any,
        category: profile.category || "Fashion",
      },
    } as any);
    await logSave();

    revalidatePath("/tenantdashboard/digital-storefront");
    revalidatePath("/tenantdashboard/profile-settings");
    revalidatePath("/");

    return {
      success: true,
      data: toStorefront((await ownShop(tenant.id, tenant.id))!),
      stockKept,
    };
  } catch (error: any) {
    console.error("[UPDATE_STOREFRONT_ERROR]:", error);
    return {
      success: false,
      error: error.message || "Failed to update storefront profile",
    };
  }
}

/**
 * Open or closed, saved the moment the switch is pressed. Nothing else on the
 * storefront form is touched, so unsaved edits stay unsaved.
 */
export async function setShopOpenAction(userId: string, shopId: string, open: boolean) {
  try {
    const account = await requireStore(userId, { sections: ["storefront"], staff: ["tenant_monitoring"] });
    const tenant = await prisma.tenant.findUnique({ where: { userId }, select: { id: true } });
    const shop = tenant && (await ownShop(tenant.id, shopId || tenant.id));
    if (!shop) return { success: false as const, error: "That shop isn't linked to this account. Reload the page." };
    if (account.tenantStaff) {
      const lease = await prisma.lease.findUnique({ where: { id: account.tenantStaff.leaseId }, select: { shopId: true, status: true } });
      if (lease?.status !== "ACTIVE" || lease.shopId !== shopKey(shop)) {
        return { success: false as const, error: "You can only edit the shop of your own space." };
      }
    }
    const where = { id: shop.id };
    const data = { isOpen: Boolean(open) };
    const save = shop.isMain
      ? prisma.tenant.update({ where, data, select: { id: true } })
      : prisma.unitShop.update({ where, data, select: { id: true } });
    if (account.type === "ADMIN") {
      await audited(
        account.id,
        { area: "TENANTS", action: "CHANGED", targetId: shop.id, summary: `Marked the shop ${shop.shopName || "New shop"} ${open ? "open" : "closed"}` },
        save,
      );
    } else {
      await save;
      await logSpace({
        section: "STORE_STOREFRONT",
        action: "CHANGED",
        summary: `Marked the shop ${open ? "open" : "closed"}`,
        shop: { tenantId: tenant.id, shopId: shopKey(shop) },
      });
    }
    revalidatePath("/");
    revalidatePath(`/shop/${shop.id}`);
    return { success: true as const, open: Boolean(open) };
  } catch (error) {
    console.error("[SET_SHOP_OPEN_ERROR]:", error);
    return { success: false as const, error: "Couldn't change it. Try again." };
  }
}

export async function updateTenantProfileAction(
  userId: string,
  data: {
    name?: string;
    email?: string;
    shopName?: string;
    description?: string;
    logoUrl?: string;
  },
) {
  try {
    await requireTenantSelf(userId);
    const updateTasks = [];

    // The email follows the same rules as the other settings pages: Gmail only,
    // and never for Google-only accounts (it's their Google identity).
    if (data.email) {
      const email = data.email.trim().toLowerCase();
      const me = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, password: true } });
      if (me && email !== me.email) {
        if (me.password === "GOOGLE_OAUTH" || me.password === "OAUTH_USER") {
          return { success: false, error: "Your account signs in with Google, so its email can't be changed." };
        }
        if (!/^[^\s@]+@gmail\.com$/.test(email)) {
          return { success: false, error: "Your email must be a Gmail address (@gmail.com)." };
        }
        // One account per email, whatever its role or capitals.
        const taken = await findAccountByEmail(email);
        if (taken && taken.id !== userId) {
          return { success: false, error: "That email is already used by another account." };
        }
      }
      data.email = email;
    }

    // Update User details
    if (data.name || data.email) {
      updateTasks.push(
        prisma.user.update({
          where: { id: userId },
          data: {
            name: data.name,
            email: data.email,
          },
        }),
      );
    }

    // Update Tenant details
    if (
      data.shopName !== undefined ||
      data.description !== undefined ||
      data.logoUrl !== undefined
    ) {
      updateTasks.push(
        prisma.tenant.update({
          where: { userId },
          data: {
            shopName: data.shopName,
            description: data.description,
            logoUrl: data.logoUrl,
          },
        }),
      );
    }

    await Promise.all(updateTasks);

    revalidatePath("/tenantdashboard/profile-settings");
    revalidatePath("/tenantdashboard");

    return { success: true };
  } catch (error: any) {
    console.error("[UPDATE_PROFILE_ERROR]:", error);
    return { success: false, error: error.message };
  }
}

export async function getStorefrontAction(userId: string) {
  try {
    const account = await requireStore(userId, { sections: ["overview", "storefront", "payments"], staff: ["tenant_monitoring"] });
    const tenant = await prisma.tenant.findUnique({
      where: { userId },
    });

    if (!tenant) return { success: false, error: "No storefront found" };
    const shop = await workspaceShop(account, tenant);
    if (!shop) return { success: false, error: "No storefront found" };

    return { success: true, data: toStorefront(shop) };
  } catch (error: any) {
    console.error("[GET_STOREFRONT_ERROR]:", error);
    return {
      success: false,
      error: error.message || "Failed to fetch storefront",
    };
  }
}

export async function getTenantProfileAction(userId: string) {
  try {
    await requireTenantSelf(userId);
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        tenant: true,
      },
    });

    if (!user) return { success: false, error: "User not found" };

    return {
      success: true,
      data: {
        name: user.name,
        email: user.email,
        shopName: user.tenant?.shopName || "",
        description: user.tenant?.description || "",
        logoUrl: user.tenant?.logoUrl || "",
        unitId: user.tenant?.unitId || "N/A",
        status: user.tenant?.status || "ACTIVE",
      },
    };
  } catch (error: any) {
    console.error("[GET_PROFILE_ERROR]:", error);
    return { success: false, error: error.message };
  }
}

export async function deactivateTenantTerminalAction(userId: string) {
  try {
    await requireTenantSelf(userId);
    await prisma.tenant.update({
      where: { userId },
      data: { status: "SUSPENDED" },
    });

    revalidatePath("/tenantdashboard/profile-settings");
    revalidatePath("/admindashboard/tenant-monitoring");

    return { success: true };
  } catch (error: any) {
    console.error("[DEACTIVATE_TENANT_ERROR]:", error);
    return { success: false, error: error.message };
  }
}

/** Rating (approved reviews) and floor (from the unit) for directory cards. */
async function storefrontExtras(shops: Pick<Shop, "id" | "tenantId" | "unitId" | "unitIds">[]) {
  const ids = [...new Set(shops.map((t) => t.tenantId))];
  const firstUnit = (t: Pick<Shop, "unitId" | "unitIds">) => t.unitIds[0] ?? t.unitId;
  const units = shops.map(firstUnit).filter((u): u is string => !!u && u !== "PENDING_ASSIGNMENT");
  const now = systemNow();
  const [ratings, slots, promos] = await Promise.all([
    ids.length
      ? prisma.review.groupBy({
          by: ["tenantId", "shopId"],
          where: { tenantId: { in: ids }, isApproved: true },
          _avg: { rating: true },
          _count: { _all: true },
        })
      : Promise.resolve([] as any[]),
    units.length
      ? prisma.areaSlot.findMany({ where: { unit_id: { in: units } }, select: { unit_id: true, floor: true } })
      : Promise.resolve([] as { unit_id: string; floor: string }[]),
    // The promo the admin approved that is running right now (newest per shop).
    ids.length
      ? prisma.tenantPromo.findMany({
          where: { tenantId: { in: ids }, status: "APPROVED", startDate: { lte: now }, endDate: { gte: now } },
          select: { id: true, tenantId: true, shopId: true, title: true, mediaType: true, promoImage: true, promoVideo: true, endDate: true },
          orderBy: { startDate: "desc" },
        })
      : Promise.resolve([] as any[]),
  ]);
  // Keyed by public shop id (the tenant id for a main shop).
  const ratingBy = new Map(ratings.map((r: any) => [r.shopId ?? r.tenantId, { avg: r._avg.rating || 0, count: r._count._all }]));
  const floorBy = new Map(slots.map((s) => [s.unit_id, s.floor]));
  const promoBy = new Map<string, any>();
  // A promo belongs to one shop; a main shop's id is the tenant's id.
  for (const p of promos as any[]) {
    const key = p.shopId ?? p.tenantId;
    if (!promoBy.has(key)) promoBy.set(key, p);
  }
  return (t: Pick<Shop, "id" | "unitId" | "unitIds">) => {
    const p = promoBy.get(t.id);
    return {
      avgRating: ratingBy.get(t.id)?.avg ?? 0,
      reviewCount: ratingBy.get(t.id)?.count ?? 0,
      floor: floorBy.get(firstUnit(t)) || null,
      activePromo: p
        ? {
            id: p.id,
            title: p.title,
            mediaType: p.mediaType === "VIDEO" && p.promoVideo ? ("VIDEO" as const) : ("IMAGE" as const),
            image: p.promoImage || null,
            video: p.promoVideo || null,
            endDate: new Date(p.endDate).toISOString(),
          }
        : null,
    };
  };
}

/**
 * Directory cards only: no product lists or sales posts (they can be large),
 * just what the card shows.
 */
export async function getDirectoryShopsAction() {
  try {
    const shops = await listPublicShops();
    const extras = await storefrontExtras(shops);
    return {
      success: true,
      data: shops.map((s) => {
        const { products: _p, post_sales: _s, ...card } = toStorefront(s);
        return { ...card, ...extras(s) } as DigitalStorefront;
      }),
    };
  } catch (error: any) {
    console.error("[GET_DIRECTORY_SHOPS_ERROR]:", error);
    return { success: false, error: error.message || "Failed to fetch directory" };
  }
}

/** Public view of a shop's products: hidden ones removed. */
function publicProducts(products: unknown): any {
  return (Array.isArray(products) ? products : []).filter((p: any) => p && isListed(p));
}

export async function getAllStorefrontsAction() {
  try {
    const shops = await listPublicShops();
    const extras = await storefrontExtras(shops);

    return {
      success: true,
      data: shops.map(
        (s) =>
          ({
            ...toStorefront(s),
            // Products hidden by the shop never reach public pages.
            products: publicProducts(s.products),
            ...extras(s),
          }) as DigitalStorefront,
      ),
    };
  } catch (error: any) {
    console.error("[GET_ALL_STOREFRONTS_ERROR]:", error);
    return {
      success: false,
      error: error.message || "Failed to fetch directory",
    };
  }
}

export async function getAllTenantsAction() {
  try {
    await requireStaffAny("tenant_monitoring", "payments");
    await askIncomingTenants();
    const tenants = await (prisma as any).tenant.findMany({
      orderBy: { shopName: "asc" },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            phone: true,
          },
        },
        reviews: {
          where: { isApproved: true },
          select: { rating: true },
        },
        requiredDocuments: { select: { id: true, status: true, returnedReason: true, submittedAt: true, file: true, document: { select: { title: true } } } },
        leases: {
          where: { status: "ACTIVE" },
          select: {
            id: true,
            unitId: true,
            startDate: true,
            endDate: true,
            monthlyRent: true,
            contracts: { where: { cancelledAt: null }, select: { endDate: true } },
          },
        },
      },
    });

    // Units from an approved reservation, for the applications still open.
    const approved = await approvedUnits(tenants.filter((t: any) => t.status === "PENDING").map((t: any) => t.userId));
    return {
      success: true,
      data: tenants.map((t: any) => {
        const totalRating = t.reviews.reduce(
          (acc: number, r: any) => acc + r.rating,
          0,
        );
        const avgRating =
          t.reviews.length > 0 ? totalRating / t.reviews.length : 0;

        return {
          id: t.id,
          shopName: t.shopName,
          unitId: t.unitId,
          status: t.status,
          user: t.user,
          phone: t.phone,
          companyName: t.companyName,
          businessAddress: t.businessAddress,
          // Which documents are on file; links are made one at a time when opened.
          documents: (Array.isArray(t.documents) ? t.documents : []).map((d: any) => ({
            type: String(d.type),
            name: String(d.name ?? ""),
            uploadedAt: d.uploadedAt ?? null,
            expiresOn: d.expiresOn ?? null,
            returned: d.returned?.reason ? { reason: String(d.returned.reason), at: String(d.returned.at ?? "") } : null,
          })),
          // What the admin requires from this tenant (Admin > Documents).
          assignedDocuments: (t.requiredDocuments ?? [])
            .map((a: any) => ({
              id: a.id,
              title: a.document.title,
              status: a.status,
              returnedReason: a.returnedReason ?? null,
              fileName: a.file?.name ?? null,
              submittedAt: a.submittedAt?.toISOString() ?? null,
            }))
            .sort((a: any, b: any) => a.title.localeCompare(b.title)),
          customerAccount: CUSTOMER_ROLES.includes(t.user?.role),
          approvedUnit: approved.get(t.userId) ?? null,
          description: t.description,
          logoUrl: t.logoUrl,
          galleryUrls: t.galleryUrls,
          products: t.products,
          postSales: t.postSales,
          avgRating,
          reviewCount: t.reviews.length,
          category: t.category,
          createdAt: t.createdAt,
          leases: t.leases,
        };
      }),
    };
  } catch (error: any) {
    console.error("[GET_ALL_TENANTS_ERROR]:", error);
    return {
      success: false,
      error: error.message || "Failed to fetch tenants",
    };
  }
}

/**
 * Fetch a specific shop profile by its primary database ID.
 */
export async function getStorefrontByIdAction(id: string) {
  try {
    const shop = await findShop(id);

    if (!shop) return { success: false, error: "Shop not found" };

    return {
      success: true,
      data: {
        ...toStorefront(shop),
        products: publicProducts(shop.products),
        phone: shop.phone,
        opening_hours: shop.openingHours,
      } as DigitalStorefront,
    };
  } catch (error: any) {
    console.error("[GET_STOREFRONT_BY_ID_ERROR]:", error);
    return {
      success: false,
      error: error.message || "Failed to fetch shop details",
    };
  }
}
/**
 * May the mall office register a tenant with this email? A customer account is
 * allowed: it becomes the tenant account and keeps its password.
 */
export async function checkEmailExists(email: string) {
  try {
    await requireStaffAny("tenant_monitoring");
    const found = await findAccountByEmail(cleanEmail(email));
    const problem = found ? officeRegisterProblem(found) : null;
    const unitId = found && !problem ? await approvedUnitOf(found.id) : null;
    return {
      success: true as const,
      exists: !!found,
      problem,
      /** The customer account that would be reused. */
      customer: found && !problem ? { name: found.name || found.email } : null,
      /** The unit their approved reservation holds for them. */
      unit: unitId
        ? await prisma.areaSlot.findUnique({
            where: { unit_id: unitId },
            select: { id: true, unit_id: true, status: true, sqm_size: true, base_rent: true },
          })
        : null,
    };
  } catch (error: any) {
    console.error("[CHECK_EMAIL_ERROR]:", error);
    return { success: false as const, error: "Couldn't check that email. Please try again." };
  }
}

/**
 * Registers a new tenant from the Admin Dashboard.
 * Creates a User account + Tenant profile in a single workflow.
 */
export async function registerTenantAction(data: {
  email: string;
  password: string;
  shopName: string;
  category: string;
  unitId: string;
  rentCost: number;
  /** Give the customer account that becomes the tenant this password too. */
  replacePassword?: boolean;
}) {
  try {
    const staff = await requireStaffAny("tenant_monitoring");
    // New accounts must use a Gmail address.
    const email = (data.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@gmail\.com$/.test(email)) {
      return { success: false, error: "Use the tenant's Gmail address (@gmail.com)." };
    }

    // 1. What the email already is decides what may happen with it.
    const found = await findAccountByEmail(email);
    const problem = found && officeRegisterProblem(found);
    if (problem) return { success: false, error: problem };

    // Their approved reservation is the unit they get.
    const approvedUnit = found ? await approvedUnitOf(found.id) : null;
    if (approvedUnit && approvedUnit !== data.unitId) {
      return { success: false, error: `Unit ${approvedUnit} is already approved for this customer. Choose Unit ${approvedUnit}, or free it in Floor Spaces and Map first.` };
    }

    // 2. A new account needs a temporary password; an existing one keeps its own unless staff replace it.
    const setsPassword = !found || data.replacePassword === true;
    if (setsPassword && String(data.password || "").length < 6) {
      return { success: false, error: "Use a temporary password of at least 6 characters." };
    }
    const hashedPassword = setsPassword ? await bcrypt.hash(String(data.password), 10) : null;
    const store = {
      shopName: data.shopName,
      unitId: data.unitId,
      status: "ACTIVE",
      category: cleanCategory(data.category),
      description: `${cleanCategory(data.category)} shop at SR Mall.`,
    };

    // 3. The account and its store are saved together.
    const result = await prisma.$transaction(async (tx: any) => {
      if (found) {
        const changed = await tx.user.updateMany({
          where: { id: found.id, role: { in: CUSTOMER_ROLES }, isBlacklisted: false },
          data: { role: "TENANT", ...(hashedPassword ? { password: hashedPassword } : {}) },
        });
        if (!changed.count) throw new Error("This account changed just now. Check the email again.");
        // A refused or past store record is reused, with its history.
        const reused = await tx.tenant.updateMany({
          where: { userId: found.id, status: { in: REAPPLY_STATUSES } },
          data: store,
        });
        const tenant = reused.count
          ? await tx.tenant.findUnique({ where: { userId: found.id } })
          : await tx.tenant.create({ data: { userId: found.id, ...store, galleryUrls: [], products: [], createdAt: systemNow() } });
        // The lease still starts with the first payment, on Rent Requests.
        await giveChosenUnit(tx, tenant.id, found.id, data.unitId);
        return { user: { id: found.id }, tenant };
      }
      const newUser = await tx.user.create({
        data: { email, password: hashedPassword, name: data.shopName, role: "TENANT" },
      });
      const newTenant = await tx.tenant.create({
        data: { userId: newUser.id, ...store, galleryUrls: [], products: [], createdAt: systemNow() },
      });
      await giveChosenUnit(tx, newTenant.id, newUser.id, data.unitId);
      return { user: newUser, tenant: newTenant };
    });
    if (found) {
      await cancelInvitations(found.id);
      forgetAccount(found.id);
    }

    revalidatePath("/");
    revalidatePath("/admindashboard/tenant-monitoring");

    revalidatePath("/admindashboard/space-manager");
    revalidatePath("/admindashboard/rent-requests");
    await recordAudit(staff.id, {
      area: "TENANTS",
      action: "CREATED",
      targetId: result.tenant.id,
      summary: found
        ? `Made the customer account ${email} the tenant ${data.shopName}${setsPassword ? " and gave it a new password" : ""}`
        : `Added the tenant ${data.shopName} (${email})`,
      changes: auditFacts("after", [
        ["Unit", data.unitId],
        ["Category", data.category],
      ]),
    });

    return {
      success: true,
      data: {
        userId: result.user.id,
        tenantId: result.tenant.id,
        shopName: result.tenant.shopName,
        passwordSet: setsPassword,
      },
    };
  } catch (error: any) {
    if (error?.code === "P2002") return { success: false, error: "An account already uses this email." };
    console.error("[REGISTER_TENANT_ERROR]:", error);
    return {
      success: false,
      error: error.message || "Failed to register new tenant",
    };
  }
}

export async function approveTenantAction(tenantId: string, chosenUnit?: string) {
  try {
    const staff = await requireStaffAny("bookings", "tenant_monitoring");
    await askIncomingTenants(String(tenantId));
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      include: {
        user: { select: safeUserSelect },
        requiredDocuments: { select: { status: true, document: { select: { title: true } } } },
      },
    });

    if (!tenant) return { success: false, error: "Application not found" };
    if (tenant.status !== "PENDING") {
      return { success: false, error: "This application was already decided." };
    }
    const applicantRole = tenant.user?.role ?? "";
    // An approved reservation is the shop's unit; without one, the unit staff chose (if any).
    const approvedUnit = await approvedUnitOf(tenant.userId);
    const unitId = approvedUnit ?? chosenUnit;
    const givenUnit = unitId && unitId !== "PENDING_ASSIGNMENT" ? unitId : null;
    const fromCustomer = CUSTOMER_ROLES.includes(applicantRole);
    // Only a customer (or the tenant account made by the form) can be approved.
    if (!fromCustomer && applicantRole !== "TENANT") {
      return { success: false, error: "This account can't become a tenant: it is a staff account." };
    }
    if (tenant.user?.isBlacklisted) {
      return { success: false, error: "This account is blocked. Unblock it in User Management first." };
    }
    if (detailsMissing(tenant)) {
      return { success: false, error: "Can't verify yet: the tenant hasn't filled in their business details. They do it on their tenant Home." };
    }
    // Verified means every document on the admin's list is in and none was sent back.
    const docs = documentCheck(
      Array.isArray(tenant.documents) ? (tenant.documents as TenantDocument[]) : [],
      toPHDateInput(systemNow()),
      tenant.requiredDocuments.map((a) => ({ title: a.document.title, status: a.status })),
    );
    if (!docs.requiredCount) return { success: false, error: "Can't verify yet: add the documents incoming tenants must submit in Documents first." };
    if (docs.missing.length) return { success: false, error: `Can't verify yet: ${docs.missing.join(", ")} not uploaded.` };
    if (docs.returned.length) return { success: false, error: `Can't verify yet: the ${docs.returned.join(", ")} was sent back and not uploaded again.` };

    const entry = await auditEntry(staff.id, {
      area: "TENANTS",
      action: "APPROVED",
      targetId: tenantId,
      summary: `Verified the tenant account ${tenant.shopName || "New shop"}`,
      changes: auditChanges([
        ["Status", tenant.status, "ACTIVE"],
        ["Unit", tenant.unitId, unitId || tenant.unitId],
        ["Account type", applicantRole, "TENANT"],
      ]),
    });
    await prisma.$transaction(async (tx) => {
      // Both only if nothing changed since they were read.
      const decided = await tx.tenant.updateMany({
        where: { id: tenantId, status: "PENDING" },
        data: { status: "ACTIVE", ...(unitId && { unitId }) },
      });
      const account = await tx.user.updateMany({
        where: { id: tenant.userId, role: applicantRole, isBlacklisted: false },
        data: { role: "TENANT" },
      });
      if (!decided.count || !account.count) throw new Error("This application changed just now. Reload and try again.");
      if (givenUnit) await giveChosenUnit(tx, tenantId, tenant.userId, givenUnit);
      await tx.auditLog.create({ data: entry });
    });
    await cancelInvitations(tenant.userId);
    // Their customer session ends: the next sign-in is as a tenant.
    forgetAccount(tenant.userId);

    revalidatePath("/admindashboard/tenant-monitoring");
    revalidatePath("/admindashboard/space-manager");
    revalidatePath("/admindashboard/rent-requests");
    revalidatePath("/");

    const { notify } = await import("@/lib/notify");
    await notify("MERCHANT_APPLICATION_UPDATE", {
      recipients: [tenant.userId],
      title: `Your account is verified · ${tenant.shopName}`,
      message: `The mall office checked your documents and verified your account${givenUnit ? `. Unit ${givenUnit} is held for you` : ""}. ${fromCustomer ? "Sign in again as a tenant, with the same email and password." : "Your whole tenant dashboard is open now."} ${givenUnit ? `Pay the first rent for Unit ${givenUnit} at the mall office to start your lease.` : "You can rent a space and set up your storefront."}`,
      link: fromCustomer ? "/login?role=tenant" : "/tenantdashboard",
      email: false,
    });

    // Gmail Notification to User
    const nextStep = givenUnit
      ? `pay the first rent for Unit ${givenUnit} at the mall office to start your lease`
      : "rent a space and set up your storefront";
    if (tenant.user && tenant.user.email) {
      try {
        const { sendMallEmail } = await import("@/lib/mall-email");
        await sendMallEmail(tenant.user.email, "Your SR Mall tenant account is verified", {
          eyebrow: "Tenant account",
          title: "Your account is verified",
          message: fromCustomer
            ? `Hello ${tenant.user.name || "there"}, the mall office checked your documents and your account is now a verified tenant account. Sign in as a tenant with the same email and password, then ${nextStep}.`
            : `Hello ${tenant.user.name || "there"}, the mall office checked your documents and verified your account. Your whole tenant dashboard is open: ${nextStep}.`,
          details: [
            ["Shop", tenant.shopName],
            ["Unit", givenUnit],
          ],
          link: fromCustomer ? "/login?role=tenant" : "/tenantdashboard",
          ctaLabel: fromCustomer ? "Sign in as a tenant" : "Open my dashboard",
        });
      } catch (err) {
        console.error("Failed to send merchant approval email:", err);
      }
    }

    return { success: true };
  } catch (error: any) {
    console.error("[APPROVE_TENANT_ERROR]:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Refuses a waiting application. A customer stays a customer; an account the
 * form itself created becomes one, so the person can sign in and apply again.
 */
export async function rejectTenantApplicationAction(tenantId: string, reason: string) {
  try {
    const staff = await requireStaffAny("leasing", "bookings", "tenant_monitoring");
    const why = String(reason || "").trim().slice(0, 1000);
    if (!why) return { success: false, error: "Please write why, so the applicant knows." };
    const tenant = await prisma.tenant.findUnique({
      where: { id: String(tenantId) },
      include: { user: { select: safeUserSelect }, _count: { select: { leases: true, invoices: true } } },
    });
    if (!tenant) return { success: false, error: "Application not found" };
    if (tenant.status !== "PENDING") return { success: false, error: "This application was already decided." };
    const role = tenant.user?.role ?? "";
    // "Pending" also marks a tenant between spaces: that is not an application.
    if (!CUSTOMER_ROLES.includes(role) && (role !== "TENANT" || tenant._count.leases || tenant._count.invoices)) {
      return { success: false, error: "This tenant has rented before, so it isn't an application. Change its status or delete it instead." };
    }
    const entry = await auditEntry(staff.id, {
      area: "TENANTS",
      action: "REJECTED",
      targetId: tenant.id,
      summary: `Rejected the tenant application of ${tenant.shopName || "New shop"}`,
      changes: auditChanges([
        ["Status", tenant.status, "REJECTED"],
        ["Account type", role, "CUSTOMER"],
      ]),
      reason: why,
    });
    await prisma.$transaction(async (tx) => {
      const decided = await tx.tenant.updateMany({
        where: { id: tenant.id, status: "PENDING" },
        // The days to use an approved unit start again from here.
        data: { status: "REJECTED", isOpen: false, updatedAt: systemNow() },
      });
      if (!decided.count) throw new Error("This application was already decided.");
      await tx.user.updateMany({ where: { id: tenant.userId, role: "TENANT" }, data: { role: "CUSTOMER" } });
      await tx.rentRequest.updateMany({
        where: { tenantId: tenant.id, status: "PENDING" },
        data: { status: "REJECTED", adminComment: why, decidedById: staff.id, decidedAt: systemNow() },
      });
      await tx.auditLog.create({ data: entry });
    });
    forgetAccount(tenant.userId);

    revalidatePath("/admindashboard/tenant-monitoring");
    const { notify } = await import("@/lib/notify");
    await notify("MERCHANT_APPLICATION_UPDATE", {
      recipients: [tenant.userId],
      title: `Application not approved · ${tenant.shopName}`,
      message: `Your tenant application wasn't approved. Reason: ${why} Your account stays a customer account, and you can apply again.`,
      link: "/account",
      email: false,
    });
    if (tenant.user?.email) {
      try {
        const { sendMallEmail } = await import("@/lib/mall-email");
        await sendMallEmail(tenant.user.email, "Your SR Mall tenant application was not approved", {
          eyebrow: "Tenant application",
          title: "Your application was not approved",
          message: `Hello ${tenant.user.name || "there"}, your account stays a customer account. You can apply again when you're ready.`,
          details: [["Shop", tenant.shopName]],
          note: { label: "Reason", text: why },
          link: "/become-a-tenant",
          ctaLabel: "Apply again",
        });
      } catch (err) {
        console.error("Failed to send the rejection email:", err);
      }
    }
    return { success: true };
  } catch (error) {
    console.error("[REJECT_TENANT_ERROR]:", error);
    return { success: false, error: "Couldn't reject the application. Reload and try again." };
  }
}

/**
 * Deletes a shop for good. A current shop also needs `typedName`, its own name
 * typed by staff, because its leases end with it.
 */
export async function deleteTenantAction(tenantId: string, typedName?: string) {
  try {
    const actorId = (await requireStaffAny("tenant_monitoring")).id;
    // First get the tenant to find the associated user
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      include: {
        user: { select: safeUserSelect },
        leases: { where: { status: "ACTIVE" }, select: { unitId: true, startDate: true }, orderBy: { startDate: "asc" } },
      },
    });

    if (!tenant) {
      return { success: false, error: "Tenant not found" };
    }
    if (tenant.status === "PENDING") {
      return { success: false, error: "This application is still waiting. Reject it first." };
    }
    const current = !["PAST", "REJECTED"].includes(tenant.status);
    if (current) {
      await requireStaffAny("leasing");
      if (!sameShopName(typedName, tenant.shopName)) {
        return { success: false, error: "The shop name doesn't match. Type it again." };
      }
    }

    // The shop's unit, and any the owner holds: an approved reservation is kept
    // under their account, before the shop has a unit of its own.
    const theirUnits = {
      OR: [
        // Never a unit that someone else has now.
        { unit_id: { in: [tenant.unitId, ...tenant.leases.map((l) => l.unitId)] }, tenant_id: null },
        { status: "OCCUPIED", tenant_id: { in: [tenantId, tenant.userId].filter(Boolean) as string[] } },
      ],
    };
    const units = await prisma.areaSlot.findMany({ where: theirUnits, select: { unit_id: true }, orderBy: { unit_id: "asc" } });

    const bills = await prisma.invoice.count({ where: { tenantId } });
    const entry = await auditEntry(actorId, {
      area: "TENANTS",
      action: "DELETED",
      targetId: tenantId,
      summary: `Deleted the tenant ${tenant.shopName || "New shop"}`,
      changes: auditFacts("before", [
        ["Owner", tenant.user ? `${tenant.user.name || ""} ${tenant.user.email}`.trim() : null],
        ["Unit", units.map((u) => u.unit_id).join(", ") || tenant.unitId],
        ["Status", tenant.status],
        ["Bills deleted with it", bills],
      ]),
    });

    // The summary in Tenant History stays after the shop is gone.
    if (current) await recordTenantExit(tenantId, "REMOVED", { endedById: actorId, lease: tenant.leases[0] });

    // Use a transaction to ensure both operations complete atomically
    await prisma.$transaction(async (tx: any) => {
      await tx.auditLog.create({ data: entry });
      await tx.areaSlot.updateMany({ where: theirUnits, data: { status: "AVAILABLE", tenant_id: null } });
      // Revert the user back to CUSTOMER instead of deleting them
      if (tenant.userId) {
        await tx.user.updateMany({
          where: { id: tenant.userId, role: "TENANT" },
          data: { role: "CUSTOMER" },
        });
      }

      // Delete the tenant profile
      await tx.tenant.delete({
        where: { id: tenantId },
      });
    });
    if (tenant.userId) forgetAccount(tenant.userId);
    // Staff of this store who use their own account become customers again.
    (await releaseEndedStaff()).forEach(forgetAccount);
    if (current && tenant.userId) {
      const recipients = [tenant.userId];
      after(() =>
        notify("EXPIRING_CONTRACTS", {
          recipients,
          title: "Your shop was removed",
          message: `The management office removed ${tenant.shopName || "your shop"} from SR Mall. You can still use your account as a customer. Contact the office if this is a mistake.`,
          link: "/account",
        }),
      );
    }

    revalidatePath("/admindashboard/tenant-monitoring");
    revalidatePath("/admindashboard/space-manager");
    revalidatePath("/admindashboard/user-management");
    revalidatePath("/");
    return { success: true };
  } catch (error: any) {
    console.error("[DELETE_TENANT_ERROR]:", error);
    return {
      success: false,
      error: error.message || "Failed to delete tenant",
    };
  }
}

export async function getTenantReportDataAction(filter: ReportFilter = {}) {
  try {
    await requireStaffAny("tenant_monitoring", "payments");
    const { year, month, tenantId } = filter;
    const whole = (n: unknown, min: number, max: number) => n === undefined || (Number.isInteger(n) && (n as number) >= min && (n as number) <= max);
    if (!whole(year, 2000, 2100) || !whole(month, 0, 11) || (month !== undefined && year === undefined)) {
      return { success: false as const, error: "Choose a month and year." };
    }
    if (tenantId !== undefined && (typeof tenantId !== "string" || !tenantId)) {
      return { success: false as const, error: "Tenant not found." };
    }

    const [tenants, slots, floors] = await Promise.all([
      prisma.tenant.findMany({
        where: tenantId ? { id: tenantId } : undefined,
        select: {
          id: true,
          shopName: true,
          category: true,
          status: true,
          unitId: true,
          createdAt: true,
          user: { select: { name: true, email: true } },
          leases: {
            where: { status: "ACTIVE" },
            select: { id: true, unitId: true, startDate: true, endDate: true, monthlyRent: true },
          },
          invoices: {
            select: {
              id: true,
              invoiceNumber: true,
              month: true,
              amount: true,
              status: true,
              dueDate: true,
              paidAt: true,
              updatedAt: true,
              paymentMethod: true,
              referenceNo: true,
              unitId: true,
              lease: { select: { unitId: true, shop: { select: { shopName: true } } } },
            },
          },
        },
      }),
      prisma.areaSlot.findMany(),
      listFloors(),
    ]);

    return { success: true as const, data: buildTenantReport(tenants, slots, floors, { year, month, tenantId }) };
  } catch (error) {
    console.error("[GET_TENANT_REPORT_DATA_ERROR]:", error);
    return { success: false as const, error: "Couldn't load the report." };
  }
}

export async function adminUpdateTenantAction(
  tenantId: string,
  data: {
    shopName?: string;
    unitId?: string;
    status?: string;
    description?: string;
    rentCost?: number;
  },
  _adminUserId?: string,
) {
  try {
    const actorId = (await requireStaffAny("tenant_monitoring")).id;
    const currentTenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      include: { user: { select: { role: true } } },
    });

    if (!currentTenant) return { success: false, error: "Tenant not found" };
    // A customer's application only becomes a tenancy through Approve.
    if (
      CUSTOMER_ROLES.includes(currentTenant.user.role) &&
      ((data.status && !["PENDING", "REJECTED", "PAST", currentTenant.status].includes(data.status)) ||
        (data.unitId && data.unitId !== currentTenant.unitId))
    ) {
      return { success: false, error: "This is a customer account. To make it a tenant, use Approve & Assign Unit." };
    }

    if (data.status === "PAST" && currentTenant.status !== "PAST") {
      await recordTenantExit(tenantId, "MARKED_PAST", { endedById: actorId });
    }

    const targetUnitId = data.unitId || currentTenant.unitId;

    // Handle Unit ID change logic
    if (data.unitId && data.unitId !== currentTenant.unitId) {
      // 1. Free old slot
      if (
        currentTenant.unitId &&
        currentTenant.unitId !== "PENDING_ASSIGNMENT"
      ) {
        try {
          await prisma.areaSlot.update({
            where: { unit_id: currentTenant.unitId },
            data: { status: "AVAILABLE", tenant_id: null },
          });
        } catch (e) {
          console.warn(`Could not free unit ${currentTenant.unitId}`, e);
        }
      }
      // 2. Occupy new slot
      const newUnit = data.unitId;
      const leased = await prisma.lease.count({ where: { tenantId, status: "ACTIVE" } });
      if (leased || currentTenant.status !== "ACTIVE") await occupySlot(newUnit);
      // Not renting yet: held for them, waiting for the first payment.
      else await prisma.$transaction((tx) => giveChosenUnit(tx, tenantId, currentTenant.userId, newUnit));
    }

    // Handle Rent update if provided
    const setsRent = data.rentCost !== undefined && !!targetUnitId && targetUnitId !== "PENDING_ASSIGNMENT";
    const rentUnit = setsRent
      ? await prisma.areaSlot.findUnique({ where: { unit_id: targetUnitId }, select: { base_rent: true } })
      : null;
    const changes = auditChanges([
      ["Shop name", currentTenant.shopName, data.shopName ?? currentTenant.shopName],
      ["Unit", currentTenant.unitId, targetUnitId],
      ["Status", currentTenant.status, data.status ?? currentTenant.status],
      ...(rentUnit
        ? ([[`Listed rent of Unit ${targetUnitId}`, peso(rentUnit.base_rent), peso(data.rentCost!)]] as [string, string, string][])
        : []),
    ]);
    const entry = await auditEntry(actorId, {
      area: "TENANTS",
      action: "CHANGED",
      targetId: tenantId,
      summary: `Changed the tenant ${currentTenant.shopName || "New shop"}`,
      changes,
    });

    const [updated] = await prisma.$transaction([
      prisma.tenant.update({
        where: { id: tenantId },
        data: {
          shopName: data.shopName,
          unitId: data.unitId,
          status: data.status,
          description: data.description,
        },
      }),
      ...(setsRent ? [prisma.areaSlot.update({ where: { unit_id: targetUnitId }, data: { base_rent: data.rentCost } })] : []),
      ...(changes.length ? [prisma.auditLog.create({ data: entry })] : []),
    ]);

    revalidatePath("/admindashboard/tenant-monitoring");
    revalidatePath("/");

    return { success: true, data: updated };
  } catch (error: any) {
    console.error("[ADMIN_UPDATE_TENANT_ERROR]:", error);
    return {
      success: false,
      error: error.message || "Failed to update tenant",
    };
  }
}

/**
 * Fetch all post sales for Admin monitoring
 */
export async function getAllPostSalesAction() {
  try {
    await requireStaffAny("ads");
    const tenants = await prisma.tenant.findMany({
      select: {
        id: true,
        shopName: true,
        postSales: true,
      },
    });

    const units = await prisma.unitShop.findMany({ select: { id: true, shopName: true, postSales: true } });

    // `tenantId` here is the shop's id (a unit shop's own id for extra units).
    const allPostSales = [...tenants, ...units].flatMap((tenant) => {
      const sales = Array.isArray(tenant.postSales) ? tenant.postSales : [];
      return sales.map((sale: any) => ({
        ...sale,
        tenantId: tenant.id,
        shopName: tenant.shopName,
      }));
    });

    return { success: true as const, data: allPostSales };
  } catch (error: any) {
    console.error("[GET_ALL_POST_SALES_ERROR]:", error);
    return { success: false as const, error: "Couldn't load the shop sales." };
  }
}

/** Whichever table holds this shop, for the staff sale tools. */
async function findShopRow(shopId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { id: shopId }, select: { id: true, postSales: true } });
  if (tenant) return { ...tenant, isMain: true };
  const unit = await prisma.unitShop.findUnique({ where: { id: shopId }, select: { id: true, postSales: true } });
  return unit ? { ...unit, isMain: false } : null;
}

function saveShopSales(shop: { id: string; isMain: boolean }, sales: unknown[]) {
  const data = { postSales: sales as any };
  return shop.isMain
    ? prisma.tenant.update({ where: { id: shop.id }, data, select: { id: true } })
    : prisma.unitShop.update({ where: { id: shop.id }, data, select: { id: true } });
}

/**
 * Delete a specific post sale by admin
 */
export async function deleteAdminPostSaleAction(tenantId: string, saleId: string) {
  try {
    const staff = await requireStaffAny("ads");
    const shop = await findShopRow(tenantId);
    if (!shop) return { success: false, error: "Shop not found" };

    const sales = Array.isArray(shop.postSales) ? shop.postSales : [];
    const updatedSales = sales.filter((s: any) => s.id !== saleId);
    const gone = sales.find((s: any) => s.id === saleId) as { title?: string } | undefined;
    if (!gone) return { success: true };

    const name = await (shop.isMain
      ? prisma.tenant.findUnique({ where: { id: shop.id }, select: { shopName: true } })
      : prisma.unitShop.findUnique({ where: { id: shop.id }, select: { shopName: true } }));
    const entry = await auditEntry(staff.id, {
      area: "ADS",
      action: "DELETED",
      targetId: saleId,
      summary: `Deleted the sale post "${gone.title || "Untitled"}" of ${name?.shopName || "a shop"}`,
    });
    await prisma.$transaction([saveShopSales(shop, updatedSales), prisma.auditLog.create({ data: entry })]);

    revalidatePath("/admindashboard/ad-scheduler");
    revalidatePath("/");

    return { success: true };
  } catch (error: any) {
    console.error("[DELETE_POST_SALE_ERROR]:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Update a specific post sale by admin
 */
export async function updateAdminPostSaleAction(tenantId: string, saleId: string, newImageUrl: string, newTitle: string) {
  try {
    const staff = await requireStaffAny("ads");
    const shop = await findShopRow(tenantId);
    if (!shop) return { success: false, error: "Shop not found" };

    const sales = Array.isArray(shop.postSales) ? shop.postSales : [];
    const updatedSales = sales.map((s: any) =>
      s.id === saleId ? { ...s, image_url: newImageUrl, title: newTitle } : s
    );

    const old = sales.find((s: any) => s.id === saleId) as { title?: string } | undefined;
    if (!old) return { success: false, error: "This sale post no longer exists." };
    await audited(
      staff.id,
      {
        area: "ADS",
        action: "CHANGED",
        targetId: saleId,
        summary: `Changed the sale post "${old.title || "Untitled"}"`,
        changes: auditChanges([["Title", old.title, newTitle]]),
      },
      saveShopSales(shop, updatedSales),
    );

    revalidatePath("/admindashboard/ad-scheduler");
    revalidatePath("/");

    return { success: true };
  } catch (error: any) {
    console.error("[UPDATE_POST_SALE_ERROR]:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Tenant History for the admin: snapshots saved when a tenant left (see
 * lib/tenant-history.ts), newest first. Returns one page of the matches, or all
 * of them for the CSV export.
 */
export async function getPastTenantsAction(
  input: { search?: string; reason?: string; year?: string; page?: number; all?: boolean } = {},
) {
  try {
    await requireStaffAny("tenant_monitoring", "leasing", "users");
    // The year as it reads in the Philippines.
    const YEAR = `EXTRACT(YEAR FROM ("endedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Manila')::int`;
    const params: unknown[] = [];
    const param = (value: unknown) => `$${params.push(value)}`;
    const conditions: string[] = [];
    const search = likeText(input.search);
    if (search) {
      const like = param(`%${search}%`);
      conditions.push(`("shopName" ILIKE ${like} OR "ownerName" ILIKE ${like} OR "ownerEmail" ILIKE ${like} OR "unitId" ILIKE ${like})`);
    }
    if (input.reason && input.reason !== "ALL") conditions.push(`"reason" = ${param(String(input.reason))}`);
    if (/^\d{4}$/.test(input.year ?? "")) conditions.push(`${YEAR} = ${param(Number(input.year))}`);
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const [[matching], years] = await Promise.all([
      prisma.$queryRawUnsafe<{ total: number; unpaid: number }[]>(
        // A shop can leave more than once: its newest record counts, unless it is a tenant again.
        `WITH m AS (SELECT * FROM "TenantHistory" ${where}),
              newest AS (SELECT DISTINCT ON ("tenantId") "tenantId", "outstanding" FROM m ORDER BY "tenantId", "endedAt" DESC, "id" DESC)
         SELECT (SELECT COUNT(*) FROM m)::int AS "total",
                (SELECT COALESCE(SUM(n."outstanding"), 0) FROM newest n
                  WHERE NOT EXISTS (SELECT 1 FROM "Tenant" t WHERE t."id" = n."tenantId" AND t."status" NOT IN ('PAST', 'REJECTED')))::float AS "unpaid"`,
        ...params,
      ),
      prisma.$queryRawUnsafe<{ year: number; count: number }[]>(
        `SELECT ${YEAR} AS "year", COUNT(*)::int AS "count" FROM "TenantHistory" GROUP BY 1 ORDER BY 1 DESC`,
      ),
    ]);
    const page = clampPage(input.page, matching.total);
    const limit = input.all ? "" : `LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`;
    const rows = await prisma.$queryRawUnsafe<any[]>(
      `SELECT h.*, (SELECT t."status" FROM "Tenant" t WHERE t."id" = h."tenantId") AS "shopStatus",
              h."id" = (SELECT n."id" FROM "TenantHistory" n WHERE n."tenantId" = h."tenantId" AND n."reason" <> 'RESERVATION_REJECTED'
                         ORDER BY n."endedAt" DESC, n."id" DESC LIMIT 1) AS "latest"
         FROM (SELECT * FROM "TenantHistory" ${where} ORDER BY "endedAt" DESC, "id" DESC ${limit}) h
        ORDER BY h."endedAt" DESC, h."id" DESC`,
      ...params,
    );
    return {
      success: true as const,
      data: {
        rows: rows.map((r) => ({
          ...r,
          leaseStart: new Date(r.leaseStart).toISOString(),
          endedAt: new Date(r.endedAt).toISOString(),
          totalPaid: Number(r.totalPaid) || 0,
          outstanding: Number(r.outstanding) || 0,
          avgRating: Number(r.avgRating) || 0,
        })),
        total: matching.total,
        page,
        unpaid: matching.unpaid,
        all: years.reduce((sum, y) => sum + y.count, 0),
        years: years.map((y) => y.year),
      },
    };
  } catch (error: any) {
    console.error("[GET_TENANT_HISTORY_ERROR]:", error);
    return { success: false as const, error: "Failed to load tenant history." };
  }
}

// ─── Tenant: shop settings (Profile Settings → Shop) ─────────────────────────


export async function getMyShopSettingsAction(userId: string) {
  try {
    const account = await requireTenantSelf(userId);
    const tenant = await prisma.tenant.findUnique({ where: { userId } });
    const shop = tenant && (await workspaceShop(account, tenant));
    if (!shop) return { success: false as const, error: "No shop is linked to this account." };
    return {
      success: true as const,
      data: {
        id: shop.id,
        shopName: shop.shopName,
        description: shop.description || "",
        logoUrl: shop.logoUrl || "",
        category: shop.category || "Other",
        phone: shop.phone || "",
        openingHours: shop.openingHours || "",
        unitId: shop.unitId,
        status: shop.status || "ACTIVE",
      },
    };
  } catch (error: any) {
    console.error("[GET_SHOP_SETTINGS_ERROR]:", error);
    return { success: false as const, error: "Couldn't load your shop settings." };
  }
}

export type MyShopSettings = Extract<Awaited<ReturnType<typeof getMyShopSettingsAction>>, { success: true }>["data"];

export async function updateMyShopSettingsAction(
  userId: string,
  data: { shopId?: string; shopName: string; description?: string; category?: string; phone?: string; openingHours?: string },
) {
  try {
    await requireTenantSelf(userId);
    const shopName = (data.shopName || "").trim();
    if (shopName.length < 2 || shopName.length > 80) {
      return { success: false, error: "Shop name must be 2–80 characters." };
    }
    const category = cleanCategory(data.category);
    const phone = (data.phone || "").trim();
    if (phone && !/^[+0-9()\-\s]{7,20}$/.test(phone)) {
      return { success: false, error: "Enter a valid shop phone number." };
    }
    const description = (data.description || "").trim().slice(0, 1000);
    const openingHours = (data.openingHours || "").trim().slice(0, 120);

    const tenant = await prisma.tenant.findUnique({ where: { userId }, select: { id: true } });
    const shop = tenant && (await ownShop(tenant.id, data.shopId || tenant.id));
    if (!shop) return { success: false, error: "No shop is linked to this account." };
    const changes = {
      shopName,
      description: description || null,
      category,
      phone: phone || null,
      openingHours: openingHours || null,
    };
    if (shop.isMain) await prisma.tenant.update({ where: { id: shop.id }, data: changes });
    else await prisma.unitShop.update({ where: { id: shop.id }, data: changes });

    revalidatePath("/tenantdashboard");
    revalidatePath("/");
    return { success: true };
  } catch (error: any) {
    console.error("[UPDATE_SHOP_SETTINGS_ERROR]:", error);
    return { success: false, error: "Couldn't save your shop settings." };
  }
}

/** Upload a shop logo: updates the shop only (not the owner's personal avatar). */
export async function uploadShopLogoAction(userId: string, formData: FormData) {
  try {
    await requireTenantSelf(userId);
    const file = formData.get("file") as File | null;
    if (!file) return { success: false, error: "No file provided." };
    if (!file.type?.startsWith("image/")) return { success: false, error: "Please choose an image file." };
    if (file.size > 5 * 1024 * 1024) return { success: false, error: "Images must be under 5 MB." };

    const { validateImageFile } = await import("@/lib/cloud-storage");
    const check = validateImageFile(file);
    if (!check.valid) return { success: false, error: check.error };
    const { storeFile } = await import("@/lib/upload-server");
    const { url } = await storeFile(file, "tenant-logos");
    const tenant = await prisma.tenant.findUnique({ where: { userId }, select: { id: true } });
    const shop = tenant && (await ownShop(tenant.id, String(formData.get("shopId") || tenant.id)));
    if (!shop) return { success: false, error: "No shop is linked to this account." };
    if (shop.isMain) await prisma.tenant.update({ where: { id: shop.id }, data: { logoUrl: url } });
    else await prisma.unitShop.update({ where: { id: shop.id }, data: { logoUrl: url } });

    revalidatePath("/tenantdashboard");
    revalidatePath("/");
    return { success: true, url };
  } catch (error: any) {
    console.error("[UPLOAD_SHOP_LOGO_ERROR]:", error);
    return { success: false, error: "Couldn't upload the logo." };
  }
}

/**
 * Product page (/products/[shopId]/[productId]): the product, the shop's
 * public profile and more items from the same shop. Hidden products and
 * inactive shops are not shown.
 */
export async function getProductPageAction(shopId: string, productId: string) {
  try {
    const t = await findShop(shopId);
    if (!t || t.status !== "ACTIVE") return { success: false as const, error: "Shop not found" };
    const listed = publicProducts(t.products) as any[];
    const product = listed.find((p) => p.id === productId);
    if (!product) return { success: false as const, error: "Product not found" };

    const extras = await storefrontExtras([t]).then((fn) => fn(t));

    return {
      success: true as const,
      data: {
        product,
        shop: {
          id: t.id,
          name: t.shopName,
          logoUrl: t.logoUrl,
          unitId: t.unitId,
          floor: extras.floor,
          category: t.category,
          isOpen: t.isOpen,
          description: t.description,
          phone: t.phone,
          openingHours: t.openingHours,
          avgRating: extras.avgRating,
          reviewCount: extras.reviewCount,
          productCount: listed.length,
          joinedAt: t.createdAt.toISOString(),
        },
        moreFromShop: listed.filter((p) => p.id !== productId).slice(0, 8),
      },
    };
  } catch (error: any) {
    console.error("[GET_PRODUCT_PAGE_ERROR]:", error);
    return { success: false as const, error: "Couldn't load this product." };
  }
}

export type TenantApplicationRow = {
  id: string;
  shopName: string;
  companyName: string | null;
  category: string | null;
  phone: string | null;
  businessAddress: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
  sentAt: string;
  /** Unit held for them by an approved reservation. */
  approvedUnit: string | null;
};

/**
 * Tenant Applications: customers who filled in Become a Tenant (Account, Business,
 * Review) and wait to be accepted. Accepting makes the account a tenant
 * account that isn't verified yet; it uploads its documents next.
 */
export async function listTenantApplicationsAction(): Promise<{ success: true; data: TenantApplicationRow[] } | { success: false; error: string }> {
  try {
    await requireStaffAny("leasing", "tenant_monitoring", "bookings");
    const rows = await prisma.tenant.findMany({
      where: { status: "PENDING", user: { role: { in: CUSTOMER_ROLES } } },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        shopName: true,
        companyName: true,
        category: true,
        phone: true,
        businessAddress: true,
        createdAt: true,
        userId: true,
        user: { select: { name: true, email: true } },
      },
    });
    const approved = await approvedUnits(rows.map((t) => t.userId));
    return {
      success: true,
      data: rows.map((t) => ({
        id: t.id,
        shopName: t.shopName || "New shop",
        companyName: t.companyName,
        category: t.category,
        phone: t.phone,
        businessAddress: t.businessAddress,
        ownerName: t.user?.name ?? null,
        ownerEmail: t.user?.email ?? null,
        sentAt: t.createdAt.toISOString(),
        approvedUnit: approved.get(t.userId) ?? null,
      })),
    };
  } catch (error) {
    if (error instanceof AccessDenied) return { success: false, error: error.message };
    console.error("[TENANT_APPLICATIONS_ERROR]:", error);
    return { success: false, error: "Couldn't load the tenant applications." };
  }
}

/** Accept a customer's application: the account becomes a tenant account, not verified yet. */
export async function acceptTenantApplicationAction(tenantId: string) {
  try {
    const staff = await requireStaffAny("leasing", "tenant_monitoring", "bookings");
    const tenant = await prisma.tenant.findUnique({
      where: { id: String(tenantId) },
      include: { user: { select: safeUserSelect } },
    });
    if (!tenant) return { success: false, error: "Application not found" };
    if (tenant.status !== "PENDING") return { success: false, error: "This application was already decided." };
    const role = tenant.user?.role ?? "";
    if (!CUSTOMER_ROLES.includes(role)) return { success: false, error: "This application was already accepted." };
    if (tenant.user?.isBlacklisted) {
      return { success: false, error: "This account is blocked. Unblock it in User Management first." };
    }

    const entry = await auditEntry(staff.id, {
      area: "TENANTS",
      action: "APPROVED",
      targetId: tenant.id,
      summary: `Accepted the tenant application of ${tenant.shopName || "New shop"} (not verified yet)`,
      changes: auditChanges([["Account type", role, "TENANT"]]),
    });
    await prisma.$transaction(async (tx) => {
      // The tenant stays PENDING (not verified) until its documents are checked.
      const account = await tx.user.updateMany({
        where: { id: tenant.userId, role, isBlacklisted: false },
        data: { role: "TENANT" },
      });
      const still = await tx.tenant.count({ where: { id: tenant.id, status: "PENDING" } });
      if (!account.count || !still) throw new Error("This application changed just now. Reload and try again.");
      await tx.auditLog.create({ data: entry });
    });
    await cancelInvitations(tenant.userId);
    // Their customer session ends: the next sign-in is as a tenant.
    forgetAccount(tenant.userId);

    revalidatePath("/admindashboard/rent-requests");
    revalidatePath("/admindashboard/tenant-monitoring");

    const { notify } = await import("@/lib/notify");
    await notify("MERCHANT_APPLICATION_UPDATE", {
      recipients: [tenant.userId],
      title: `Application accepted · ${tenant.shopName}`,
      message: "Your account is now a tenant account. Sign in as a tenant with the same email and password, then upload your business documents on Home to get verified.",
      link: "/login?role=tenant",
      email: false,
    });
    if (tenant.user?.email) {
      try {
        const { sendMallEmail } = await import("@/lib/mall-email");
        await sendMallEmail(tenant.user.email, "Your SR Mall tenant application was accepted", {
          eyebrow: "Tenant application",
          title: "Your application was accepted",
          message: `Hello ${tenant.user.name || "there"}, your account is now a tenant account. Sign in as a tenant with the same email and password, then upload your business documents on your tenant Home. Once the mall office checks them, your account is verified and the whole dashboard opens.`,
          details: [["Shop", tenant.shopName]],
          link: "/login?role=tenant",
          ctaLabel: "Sign in as a tenant",
        });
      } catch (err) {
        console.error("Failed to send the acceptance email:", err);
      }
    }
    return { success: true };
  } catch (error) {
    if (error instanceof AccessDenied) return { success: false, error: error.message };
    console.error("[ACCEPT_TENANT_ERROR]:", error);
    return { success: false, error: error instanceof Error && error.message.startsWith("This application") ? error.message : "Couldn't accept the application. Reload and try again." };
  }
}
