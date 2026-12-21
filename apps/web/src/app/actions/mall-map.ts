"use server";

/**
 * Mall Map: the traced floor plan (lib/mall-map-data.ts) plus what the office
 * changed on the admin Mall Map page (MallMapPlace rows): names, categories,
 * descriptions, photos, hours, hidden places and the unit each place is.
 */
import { revalidatePath } from "next/cache";
import { endedUnits } from "@/lib/approved-unit-settings-server";
import { prisma, type Prisma } from "@srmall/database";
import { AccessDenied } from "@/lib/auth-server";
import { requireStaffAny } from "@/lib/action-guard";
import { recordAudit } from "@/lib/audit-server";
import { listPublicShops, type Shop } from "@/lib/shops";
import { storeFile } from "@/lib/upload-server";
import { saleEndsAt, saleState, formatSaleDate, type PostSaleLike } from "@/lib/post-sales";
import { invoiceStatus, listedRent } from "@/lib/leasing";
import { OPEN_BILL } from "@/lib/rent-bills";
import { realPicture } from "@/lib/media";
import { systemNow } from "@/lib/clock";
import { CATEGORIES, PLACES } from "@/lib/mall-map-data";
import { MAP_STATUS, MAX_PHOTOS, unitDecides, type MapEdit, type MapShop, type MapUnit } from "@/lib/mall-map";

type Fail = { success: false; error: string };
const fail = (error: string): Fail => ({ success: false, error });

/** The table isn't there until its migration is applied: the plan alone is shown. */
const missingTable = (e: unknown) => (e as { code?: string })?.code === "P2021";
/** The photos, status and typed unit columns came in a later migration. */
const missingColumn = (e: unknown) => (e as { code?: string })?.code === "P2022";

const LIMITS = { name: 80, description: 500, hours: 120, phone: 40, keywords: 200 };
const BEFORE = {
  id: true,
  name: true,
  category: true,
  description: true,
  unitId: true,
  hidden: true,
  photoUrl: true,
  hours: true,
  phone: true,
  keywords: true,
} as const;
type Row = Prisma.MallMapPlaceGetPayload<{ select: typeof BEFORE }> & { photoUrls?: string[]; status?: string | null; unitLabel?: string | null };

async function readEdits(): Promise<{ edits: Record<string, MapEdit>; ready: boolean; details: boolean }> {
  try {
    let details = true;
    const rows: Row[] = await prisma.mallMapPlace.findMany().catch(async (e) => {
      if (!missingColumn(e)) throw e;
      details = false;
      return prisma.mallMapPlace.findMany({ select: BEFORE });
    });
    return {
      ready: true,
      details,
      edits: Object.fromEntries(
        rows.map((r) => [
          r.id,
          {
            name: r.name,
            category: r.category,
            description: r.description,
            unitId: r.unitId,
            hidden: r.hidden,
            // A photo saved before a place could have several.
            photoUrls: r.photoUrls?.length ? r.photoUrls : r.photoUrl ? [r.photoUrl] : [],
            status: r.status ?? null,
            unitLabel: r.unitLabel ?? null,
            hours: r.hours,
            phone: r.phone,
            keywords: r.keywords,
          },
        ]),
      ),
    };
  } catch (e) {
    if (missingTable(e)) return { edits: {}, ready: false, details: false };
    throw e;
  }
}

/** The sale a shop is running today, if any. */
function runningSale(posts: unknown): MapShop["sale"] {
  if (!Array.isArray(posts)) return null;
  const now = systemNow();
  for (const raw of posts) {
    const post = raw as PostSaleLike & { title?: string | null };
    if (post?.title && saleState(post, now) === "RUNNING") return { title: post.title, endsOn: formatSaleDate(saleEndsAt(post)) };
  }
  return null;
}

const shopCard = (s: Shop): MapShop => ({
  id: s.id,
  name: s.shopName,
  logoUrl: realPicture(s.logoUrl),
  cover: (s.galleryUrls ?? []).map(realPicture).find(Boolean) ?? null,
  category: s.category || null,
  description: s.description?.trim() || null,
  phone: s.phone?.trim() || null,
  openingHours: s.openingHours?.trim() || null,
  isOpen: s.isOpen,
  sale: runningSale(s.postSales),
});

/** Units linked to places, with their shop (when rented) and availability. */
async function unitsFor(unitIds: string[]): Promise<Record<string, MapUnit>> {
  if (!unitIds.length) return {};
  const [rows, shops, ended] = await Promise.all([
    prisma.areaSlot.findMany({
      where: { unit_id: { in: unitIds } },
      select: { id: true, unit_id: true, status: true, sqm_size: true, base_rent: true, space_images: true },
    }),
    listPublicShops(),
    endedUnits(),
  ]);
  const slots = rows.map((s) => (ended.has(s.unit_id) ? { ...s, status: "AVAILABLE" } : s));
  return Object.fromEntries(
    slots.map((s) => {
      const shop = shops.find((sh) => sh.unitIds.includes(s.unit_id));
      return [
        s.unit_id,
        {
          slotId: s.id,
          unitId: s.unit_id,
          status: s.status,
          sqm: s.sqm_size,
          rent: listedRent(s),
          photo: s.space_images.map(realPicture).find(Boolean) ?? null,
          shop: shop ? shopCard(shop) : null,
        },
      ];
    }),
  );
}

/** Everyone: the office's changes and the linked units, for drawing the map. */
export async function getMallMapAction(): Promise<
  { success: true; data: { edits: Record<string, MapEdit>; units: Record<string, MapUnit>; ready: boolean; details: boolean } } | Fail
> {
  try {
    const { edits, ready, details } = await readEdits();
    const linked = [...new Set(Object.values(edits).map((e) => e.unitId).filter((u): u is string => !!u))];
    return { success: true, data: { edits, units: await unitsFor(linked), ready, details } };
  } catch (e) {
    console.error("[MALL_MAP]", e);
    return fail("Couldn't load the mall map.");
  }
}

/** Mall Map page: every unit, to link a place to one. */
export async function listMapUnitsAction(): Promise<{ success: true; data: { unitId: string; floor: string; status: string }[] } | Fail> {
  try {
    await requireStaffAny("spaces");
    const rows = await prisma.areaSlot.findMany({ select: { unit_id: true, floor: true, status: true } });
    return {
      success: true,
      data: rows
        .map((r) => ({ unitId: r.unit_id, floor: r.floor, status: r.status }))
        .sort((a, b) => a.unitId.localeCompare(b.unitId, undefined, { numeric: true, sensitivity: "base" })),
    };
  } catch (e) {
    if (e instanceof AccessDenied) return fail(e.message);
    console.error("[MALL_MAP_UNITS]", e);
    return fail("Couldn't load the units.");
  }
}

/** Mall Map page: save one place. Empty text keeps the plan's own value. */
export async function saveMallMapPlaceAction(id: string, input: MapEdit): Promise<{ success: true } | Fail> {
  try {
    const staff = await requireStaffAny("spaces");
    const place = PLACES.find((p) => p.id === id);
    if (!place) return fail("This place isn't on the map.");
    const text = (v: unknown, max: number) => {
      const s = String(v ?? "").trim().slice(0, max);
      return s || null;
    };
    const name = text(input?.name, LIMITS.name);
    const description = text(input?.description, LIMITS.description);
    const category = input?.category && CATEGORIES.some((c) => c.id === input.category) ? input.category : null;
    const unitId = text(input?.unitId, 40);
    const unitLabel = unitId ? null : text(input?.unitLabel, 40);
    // Once linked, the unit itself says whether it is available, pending or rented.
    const status = input?.status && input.status in MAP_STATUS && !(unitId && unitDecides(input.status)) ? input.status : null;
    const photoUrls: string[] = [];
    for (const raw of Array.isArray(input?.photoUrls) ? input.photoUrls : []) {
      const url = realPicture(text(raw, 500));
      if (!url || (!/^https:\/\//.test(url) && !url.startsWith("/"))) return fail("One of the photos didn't upload. Remove it and add it again.");
      if (!photoUrls.includes(url)) photoUrls.push(url);
    }
    if (photoUrls.length > MAX_PHOTOS) return fail(`A place can have up to ${MAX_PHOTOS} photos.`);
    if (unitId) {
      const unit = await prisma.areaSlot.findUnique({ where: { unit_id: unitId }, select: { id: true } });
      if (!unit) return fail(`Unit ${unitId} doesn't exist.`);
      // One place per unit, so a click on the unit's shop finds one spot.
      const other = await prisma.mallMapPlace.findFirst({ where: { unitId, id: { not: id } }, select: { id: true } });
      if (other) {
        const otherName = PLACES.find((p) => p.id === other.id)?.name ?? other.id;
        return fail(`Unit ${unitId} is already linked to ${otherName}. Unlink it there first.`);
      }
    }
    const data = {
      name: name === place.name ? null : name,
      category: category === place.cat ? null : category,
      description: description === (place.desc ?? null) ? null : description,
      unitId,
      hidden: !!input?.hidden,
      photoUrl: photoUrls[0] ?? null,
      hours: text(input?.hours, LIMITS.hours),
      phone: text(input?.phone, LIMITS.phone),
      keywords: text(input?.keywords, LIMITS.keywords),
      updatedById: staff.id,
    };
    const added = { photoUrls, status, unitLabel };
    try {
      await prisma.mallMapPlace.upsert({ where: { id }, create: { id, ...data, ...added }, update: { ...data, ...added } });
    } catch (e) {
      // Before their migration, a save that doesn't use them still works.
      if (!missingColumn(e)) throw e;
      if (photoUrls.length > 1 || status || unitLabel) return fail("More photos, the status and typed units aren't set up in the database yet.");
      await prisma.mallMapPlace.upsert({ where: { id }, create: { id, ...data }, update: data, select: { id: true } });
    }
    await recordAudit(staff.id, {
      area: "SPACES",
      action: "CHANGED",
      targetId: id,
      summary: `Updated ${name || place.name} on the mall map${unitId || unitLabel ? ` (Unit ${unitId || unitLabel})` : ""}`,
    });
    revalidatePath("/available-spaces");
    return { success: true };
  } catch (e) {
    if (e instanceof AccessDenied) return fail(e.message);
    if (missingTable(e)) return fail("The mall map table isn't set up in the database yet.");
    console.error("[MALL_MAP_SAVE]", e);
    return fail("Couldn't save the place. Please try again.");
  }
}

/** Mall Map page: back to what the floor plan says. */
export async function resetMallMapPlaceAction(id: string): Promise<{ success: true } | Fail> {
  try {
    const staff = await requireStaffAny("spaces");
    const place = PLACES.find((p) => p.id === id);
    if (!place) return fail("This place isn't on the map.");
    await prisma.mallMapPlace.deleteMany({ where: { id } });
    await recordAudit(staff.id, { area: "SPACES", action: "CHANGED", targetId: id, summary: `Reset ${place.name} on the mall map to the floor plan` });
    revalidatePath("/available-spaces");
    return { success: true };
  } catch (e) {
    if (e instanceof AccessDenied) return fail(e.message);
    if (missingTable(e)) return fail("The mall map table isn't set up in the database yet.");
    console.error("[MALL_MAP_RESET]", e);
    return fail("Couldn't reset the place. Please try again.");
  }
}

/** Mall Map page: a photo for a place. Returns its address, saved with the place. */
export async function uploadMallMapPhotoAction(form: FormData): Promise<{ success: true; url: string } | Fail> {
  try {
    await requireStaffAny("spaces");
    const file = form.get("file");
    if (!(file instanceof File) || !/^image\/(jpeg|png|webp)$/.test(file.type)) return fail("Choose a JPG, PNG or WebP photo.");
    if (file.size > 5 * 1024 * 1024) return fail("The photo is over 5 MB. Choose a smaller one.");
    const stored = await storeFile(file, "sr-mall/mall-map");
    return { success: true, url: stored.url };
  } catch (e) {
    if (e instanceof AccessDenied) return fail(e.message);
    console.error("[MALL_MAP_PHOTO]", e);
    return fail("Couldn't upload the photo. Please try again.");
  }
}

export type MapUnitStaffInfo = {
  tenantId: string;
  shopName: string;
  owner: string | null;
  leaseEnds: string;
  daysLeft: number;
  unpaid: number;
  unpaidBills: number;
  overdueBills: number;
} | null;

/** Mall Map page: who rents a unit, until when, and what they owe. Staff only. */
export async function getMapUnitStaffInfoAction(unitId: string): Promise<{ success: true; data: MapUnitStaffInfo } | Fail> {
  try {
    await requireStaffAny("spaces");
    const lease = await prisma.lease.findFirst({
      where: { unitId, status: "ACTIVE" },
      orderBy: { endDate: "desc" },
      select: { endDate: true, tenantId: true, tenant: { select: { shopName: true, user: { select: { name: true } } } } },
    });
    if (!lease) return { success: true, data: null };
    const bills = await prisma.invoice.findMany({
      where: { tenantId: lease.tenantId, status: { in: OPEN_BILL }, OR: [{ unitId }, { unitId: null }] },
      select: { amount: true, status: true, dueDate: true },
    });
    const now = systemNow();
    return {
      success: true,
      data: {
        tenantId: lease.tenantId,
        shopName: lease.tenant.shopName,
        owner: lease.tenant.user?.name ?? null,
        leaseEnds: lease.endDate.toISOString(),
        daysLeft: Math.ceil((lease.endDate.getTime() - now.getTime()) / 86_400_000),
        unpaid: bills.reduce((sum, b) => sum + b.amount, 0),
        unpaidBills: bills.length,
        overdueBills: bills.filter((b) => invoiceStatus(b.status, b.dueDate, now) === "OVERDUE").length,
      },
    };
  } catch (e) {
    if (e instanceof AccessDenied) return fail(e.message);
    console.error("[MALL_MAP_UNIT_STAFF]", e);
    return fail("Couldn't load the tenant details.");
  }
}
