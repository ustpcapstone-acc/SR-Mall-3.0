"use server";

import { auditChanges, auditFacts } from "@/lib/audit";
import { auditEntry, auditedIfChanged, systemEntry } from "@/lib/audit-server";
import { listedRent, peso } from "@/lib/leasing";
import { requireSelf, requireStaffAny } from "@/lib/action-guard";
import { prisma } from "@srmall/database";
import { revalidatePath } from "next/cache";
import { notify } from "@/lib/notify";
import { endedUnits, heldUntil, holdEnded, releaseIfEnded, releaseUnusedApprovedUnits } from "@/lib/approved-unit-settings-server";
import { formatPHDate } from "@/lib/ph-date";
import { TERMS_ERROR } from "@/lib/terms";
import { acceptanceData } from "@/lib/terms-server";
import { MAX_UNIT_RENT, NO_HOLD, twinMessage, unitKey, unitLock } from "@/lib/unit-rules";
import { unitHolds } from "@/lib/unit-holds";
import { NOT_PLACED, UNIT_BOX } from "@/lib/floor-layout";

import {
  PERMIT_MAX_BYTES,
  PERMIT_TYPES,
  RESERVATION_HOLD_LABEL,
  RESERVATION_HOLD_MS,
  RESERVATION_URGENT_MS,
  RESERVATION_WARNING_MS,
} from "@/lib/reservation-window";
import { cleanCategory } from "@/lib/shop-categories";
import { systemNow, systemTime } from "@/lib/clock";
import { syncClock } from "@/lib/clock-server";

/** Text from the admin / applicant going into an HTML email. */
/** Close the open (PENDING) reservation request for a unit with the admin's decision. */
const utcText = (d: Date) => d.toISOString().slice(0, 23);

async function closeReservationRequest(
  unitId: string,
  userId: string | null | undefined,
  status: "APPROVED" | "REJECTED" | "EXPIRED",
  comment?: string | null,
  decidedById?: string | null,
) {
  if (!userId) return;
  await prisma
    .$executeRawUnsafe(
      `UPDATE "SpaceReservation" SET "status" = $3, "adminComment" = $4, "decidedById" = $5, "decidedAt" = $6::timestamp(3)
        WHERE "unitId" = $1 AND "userId" = $2 AND "status" = 'PENDING'`,
      unitId,
      userId,
      status,
      comment?.trim() || null,
      decidedById ?? null,
      // System time: the days to use an approved unit count from here.
      utcText(systemNow()),
    )
    .catch((e) => console.error("[reservation] close request failed:", e));
}

export type PermitUpload = { url: string; name: string; type: string; size: number; key?: string };

const PERMIT_KEY_RE = /^cloudinary:(raw|image):business-permits\/[\w\-./]+$|^local:business-permits\/[\w\-.]+$/;

/**
 * Admin only: a short-lived link to a reservation's business permit.
 * Cloudinary blocks public PDF delivery, and permits are personal documents,
 * so the browser gets a signed download link that expires in 5 minutes.
 */
export async function getPermitLinkAction(_adminUserId: string | undefined, unitId: string) {
  try {
    await requireStaffAny("bookings", "spaces");

    const rows = await prisma.$queryRawUnsafe<{ permitUrl: string | null; permitKey: string | null }[]>(
      `SELECT "permitUrl","permitKey" FROM "SpaceReservation" WHERE "unitId" = $1 AND "permitUrl" IS NOT NULL
        ORDER BY ("status" = 'PENDING') DESC, "createdAt" DESC LIMIT 1`,
      unitId,
    );
    const row = rows[0];
    if (!row?.permitUrl) return { success: false as const, error: "No business permit on file." };

    const key = row.permitKey || "";
    if (!key.startsWith("cloudinary:")) return { success: true as const, url: row.permitUrl };

    const [, resourceType, ...rest] = key.split(":");
    const cloud = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const secret = process.env.CLOUDINARY_API_SECRET;
    if (!cloud || !apiKey || !secret) return { success: true as const, url: row.permitUrl };

    const now = Math.floor(systemTime() / 1000);
    const params: Record<string, string> = {
      public_id: rest.join(":"),
      timestamp: String(now),
      expires_at: String(now + 300),
      type: "upload",
    };
    const toSign = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&");
    const { createHash } = await import("crypto");
    const signature = createHash("sha1").update(toSign + secret).digest("hex");
    const url =
      `https://api.cloudinary.com/v1_1/${cloud}/${resourceType}/download?` +
      new URLSearchParams({ ...params, api_key: apiKey, signature }).toString();
    return { success: true as const, url };
  } catch (error) {
    console.error("[reservation] permit link failed:", error);
    return { success: false as const, error: "Couldn't open the business permit." };
  }
}

export async function getAreaSlots() {
  try {
    await requireStaffAny("bookings", "spaces", "tenant_monitoring", "payments");
  } catch {
    return { success: false, error: "Failed to fetch slots", data: undefined };
  }
  return readAreaSlots();
}

/** Every slot, rent and holder included: callers decide who may see it. */
async function readAreaSlots() {
  try {
    const slots = await prisma.areaSlot.findMany({
      orderBy: { unit_id: "asc" },
    });
    return { success: true, data: slots };
  } catch (error) {
    console.error("Error fetching area slots:", error);
    return { success: false, error: "Failed to fetch slots", data: undefined };
  }
}

export async function getAreaSlotByUnitId(unit_id: string) {
  try {
    await requireStaffAny("bookings", "spaces", "tenant_monitoring");
    const slot = await prisma.areaSlot.findUnique({
      where: { unit_id },
    });
    return { success: true, data: slot };
  } catch (error) {
    console.error("Error fetching slot by unit ID:", error);
    return { success: false, error: "Failed to fetch slot" };
  }
}

/** Admin: which units a lease or tenant record is on, so the editor can lock them. */
export async function getUnitHoldsAction() {
  try {
    await requireStaffAny("bookings", "spaces");
    return { success: true as const, data: await unitHolds() };
  } catch (error) {
    console.error("[UNIT_HOLDS_ERROR]:", error);
    return { success: false as const, error: "Couldn't check which units are rented." };
  }
}

export async function upsertAreaSlot(data: {
  id?: string;
  unit_id: string;
  status: "AVAILABLE" | "OCCUPIED" | "MAINTENANCE" | "RESERVED";
  sqm_size: number;
  base_rent: number;
  space_images: string[];
  features?: string[];
  floor?: string;
  category?: string;
}) {
  try {
    if (data.category !== undefined) data = { ...data, category: cleanCategory(data.category, "others") };
    const staff = await requireStaffAny("bookings", "spaces");
    const unitId = String(data.unit_id ?? "").trim();
    if (!unitId) return { success: false, error: "Unit ID is required." };
    if (!(Number.isFinite(data.sqm_size) && data.sqm_size > 0)) {
      return { success: false, error: "Enter the space size in square meters." };
    }
    if (!(Number.isFinite(data.base_rent) && data.base_rent > 0 && data.base_rent <= MAX_UNIT_RENT)) {
      return { success: false, error: "Enter the monthly rent." };
    }
    const current = data.id
      ? await prisma.areaSlot.findUnique({
          where: { id: data.id },
          select: {
            unit_id: true,
            status: true,
            tenant_id: true,
            floor: true,
            updatedAt: true,
            sqm_size: true,
            base_rent: true,
            category: true,
            space_images: true,
            features: true,
          },
        })
      : null;
    if (data.id && !current) return { success: false, error: "This space no longer exists." };

    // Status and Unit ID are how leases, tenants and reservations find a unit.
    const hold = current ? ((await unitHolds([current.unit_id]))[current.unit_id] ?? NO_HOLD) : NO_HOLD;
    const lock = unitLock(current, hold);
    if (!lock.statuses.includes(data.status)) return { success: false, error: lock.note };
    if (current && lock.idLocked && unitId !== current.unit_id) return { success: false, error: lock.note };

    // Checked for new and renamed units only, so older records can still be edited.
    if (!current || unitId !== current.unit_id) {
      const all = await prisma.areaSlot.findMany({ select: { id: true, unit_id: true } });
      const twin = all.find((s) => s.id !== data.id && unitKey(s.unit_id) === unitKey(unitId));
      if (twin) return { success: false, error: twinMessage(twin.unit_id) };
    }

    if (data.floor !== undefined) {
      const known = await prisma.floor.findUnique({ where: { id: data.floor }, select: { id: true } });
      // A unit may stay where it is, but can't be moved to a floor that doesn't exist.
      if (!known && current?.floor !== data.floor) return { success: false, error: "Choose an existing floor." };
    }
    const floorName = async (id: string) => (await prisma.floor.findUnique({ where: { id }, select: { name: true } }))?.name ?? id;
    if (data.id && current) {
      const floor = data.floor ?? current.floor;
      const changes = auditChanges([
        ["Unit ID", current.unit_id, unitId],
        ["Monthly rent", peso(current.base_rent), peso(data.base_rent)],
        ["Size in sqm", current.sqm_size, data.sqm_size],
        ["Status", current.status, data.status],
        ["Floor", await floorName(current.floor), await floorName(floor)],
        ["Category", current.category, data.category ?? current.category],
        ["Features", current.features, data.features ?? current.features],
        ["Photos", current.space_images.join() === data.space_images.join() ? "same" : `${current.space_images.length} before`, current.space_images.join() === data.space_images.join() ? "same" : `${data.space_images.length} now`],
      ]);
      const rentChanged = current.base_rent !== data.base_rent;
      const entry = await auditEntry(staff.id, {
        area: "SPACES",
        action: "CHANGED",
        targetId: data.id,
        summary: rentChanged ? `Changed the rent of Unit ${unitId}` : `Changed Unit ${unitId}`,
        changes,
      });
      // Only if nobody reserved, rented or renamed it since it was read.
      const saved = await prisma.$transaction(async (tx) => {
        const done = await (tx.areaSlot.updateMany as any)({
        where: { id: data.id, unit_id: current.unit_id, status: current.status, tenant_id: current.tenant_id },
        data: {
          unit_id: unitId,
          // An emptied unit forgets who had it.
          ...((data.status === "AVAILABLE" || data.status === "MAINTENANCE") && { tenant_id: null }),
          // The reservation hold is timed from updatedAt: editing mustn't restart it.
          ...(current.status === "RESERVED" && data.status === "RESERVED" && { updatedAt: current.updatedAt }),
          status: data.status,
          sqm_size: data.sqm_size,
          base_rent: data.base_rent,
          space_images: data.space_images,
          ...(data.features !== undefined && { features: data.features }),
          ...(data.floor !== undefined && { floor: data.floor }),
          ...(data.category !== undefined && { category: data.category }),
          // A unit moved to another floor has to be placed on that floor's map.
          ...(data.floor !== undefined && data.floor !== current.floor && { x: NOT_PLACED, y: NOT_PLACED }),
        },
        });
        if (done.count && changes.length) await tx.auditLog.create({ data: entry });
        return done as { count: number };
      });
      if (!saved.count) {
        return { success: false, error: "This unit just changed. Close the window and open it again." };
      }
    } else {
      const entry = await auditEntry(staff.id, {
        area: "SPACES",
        action: "CREATED",
        summary: `Added Unit ${unitId}`,
        changes: auditFacts("after", [
          ["Monthly rent", peso(data.base_rent)],
          ["Size in sqm", data.sqm_size],
          ["Status", data.status],
          ["Floor", await floorName(data.floor || "ground")],
        ]),
      });
      const create = (prisma.areaSlot.create as any)({
        data: {
          unit_id: unitId,
          status: data.status,
          sqm_size: data.sqm_size,
          base_rent: data.base_rent,
          space_images: data.space_images,
          features: data.features || [],
          floor: data.floor || "ground",
          category: data.category || "retail",
          x: NOT_PLACED,
          y: NOT_PLACED,
          width: UNIT_BOX.width,
          height: UNIT_BOX.height,
        },
      });
      await prisma.$transaction([create, prisma.auditLog.create({ data: entry })]);
    }
    revalidatePath("/admindashboard/space-manager");
    revalidatePath("/");
    revalidatePath("/available-spaces");
    return { success: true };
  } catch (error: any) {
    console.error("Error upserting area slot:", error);
    if (error?.code === "P2002") {
      return { success: false, error: `Unit ID "${data.unit_id}" is already used by another space.` };
    }
    return { success: false, error: "Failed to save slot" };
  }
}

/** Slots for public pages: same data, but the rent only while a unit is open. */
export async function getPublicAreaSlots() {
  const [res, ended] = await Promise.all([readAreaSlots(), endedUnits()]);
  if (!res.success || !res.data) return res;
  const slots = res.data.map((s) => (ended.has(s.unit_id) ? { ...s, status: "AVAILABLE", tenant_id: null } : s));
  return { success: true, data: slots.map((s) => ({ ...s, base_rent: listedRent(s) })) };
}

export async function getAvailableSlots() {
  try {
    await requireStaffAny("tenant_monitoring");
    const slots = await prisma.areaSlot.findMany({
      where: { status: "AVAILABLE" },
      orderBy: { unit_id: "asc" },
    });
    return { success: true, data: slots };
  } catch (error) {
    console.error("Error fetching available slots:", error);
    return { success: false, error: "Failed to fetch available slots" };
  }
}

export async function occupySlot(unit_id: string) {
  try {
    await requireStaffAny("bookings", "spaces", "tenant_monitoring");
    await prisma.areaSlot.update({
      where: { unit_id },
      data: { status: "OCCUPIED" },
    });
    revalidatePath("/admindashboard/space-manager");
    revalidatePath("/");
    return { success: true };
  } catch (error) {
    console.error("Error occupying slot:", error);
    return { success: false, error: "Failed to occupy slot" };
  }
}

/**
 * Why this account can't reserve another unit, or null when it can. One unit
 * per account: rented, approved (even before the shop is set up) or waiting.
 */
async function reserveBlock(account: { id: string; role: string }) {
  const [tenantProfile, held, waiting, ended] = await Promise.all([
    prisma.tenant.findUnique({
      where: { userId: account.id },
      select: { status: true, unitId: true },
    }),
    prisma.areaSlot.findFirst({
      where: { tenant_id: account.id, status: "OCCUPIED" },
      select: { unit_id: true },
    }),
    // Within the hold window; an older one is about to be released.
    prisma.areaSlot.findFirst({
      where: { tenant_id: account.id, status: "RESERVED", updatedAt: { gt: new Date(systemTime() - RESERVATION_HOLD_MS) } },
      select: { unit_id: true },
    }),
    holdEnded(account.id),
  ]);
  // An approved unit nobody used in time no longer counts.
  const occupiedUnit = ended ? null : held;
  const activeTenant = tenantProfile?.status === "ACTIVE";
  const unit =
    occupiedUnit?.unit_id ||
    (activeTenant && tenantProfile.unitId && !["PENDING_ASSIGNMENT", "PENDING"].includes(tenantProfile.unitId)
      ? tenantProfile.unitId
      : null);

  if (account.role === "TENANT" || activeTenant || occupiedUnit) {
    return {
      code: "ALREADY_TENANT" as const,
      error: unit
        ? `You already have Unit ${unit}. Each account can have one unit only. Contact the mall office if you need a different space.`
        : "Your account is already a tenant account. Each account can have one unit only. Contact the mall office if you need a space.",
    };
  }
  if (waiting) {
    return {
      code: "ALREADY_RESERVED" as const,
      error: `You already reserved Unit ${waiting.unit_id}. Wait for the mall office to decide before you reserve another unit.`,
    };
  }
  return null;
}

/** For the unit window: says why before the customer fills in the form. The reservation checks it again. */
export async function getReserveBlockAction(userId: string) {
  try {
    await requireSelf(userId);
    const account = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true } });
    return account ? ((await reserveBlock(account))?.error ?? null) : null;
  } catch (error) {
    console.error("Error checking the one unit rule:", error);
    return null;
  }
}

export async function reserveSlotAction(
  unit_id: string,
  userId: string,
  userName: string,
  permit?: PermitUpload,
  acceptedTerms?: boolean,
) {
  try {
    await requireSelf(userId);
    if (acceptedTerms !== true) return { success: false, error: TERMS_ERROR };
    // The business permit is required (the admin checks it before approving).
    const permitOk =
      !!permit &&
      typeof permit.url === "string" &&
      (/^https:\/\//i.test(permit.url) || permit.url.startsWith("/uploads/")) &&
      PERMIT_TYPES.includes(permit.type) &&
      Number(permit.size) > 0 &&
      Number(permit.size) <= PERMIT_MAX_BYTES &&
      (!permit.key || PERMIT_KEY_RE.test(permit.key));
    if (!permitOk) {
      return { success: false, error: "Please upload your business permit (PDF, JPG or PNG, up to 10 MB)." };
    }

    // Who is reserving (from the database, not the caller-supplied name)
    const reserver = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, isBlacklisted: true, role: true },
    });
    if (!reserver) return { success: false, error: "Please log in again to reserve a unit." };
    if (reserver.role === "ADMIN" || reserver.role === "TENANT_STAFF") {
      return { success: false, error: "Staff accounts can't reserve a unit. Use a customer account." };
    }
    if (reserver.isBlacklisted) {
      return { success: false, error: "Your account is restricted. Please contact mall administration." };
    }
    userName = reserver.name || reserver.email.split("@")[0] || userName;

    await releaseIfEnded(reserver.id);
    // Someone else's time for this unit may be over too.
    const lastHolder = (await endedUnits()).get(unit_id);
    if (lastHolder) await releaseIfEnded(lastHolder);
    const block = await reserveBlock(reserver);
    if (block) return { success: false, ...block };

    const agreement = await acceptanceData(reserver, "RESERVATION", unit_id);

    // 1. Claim the unit atomically: only succeeds while it is still AVAILABLE,
    // so two people clicking at the same time can't both reserve it.
    const claimed = await prisma.areaSlot.updateMany({
      where: { unit_id, status: "AVAILABLE" },
      data: {
        status: "RESERVED",
        tenant_id: userId, // Store the reserving user's ID
        updatedAt: systemNow(), // The review window counts from here.
      },
    });
    if (claimed.count === 0) {
      const current = await prisma.areaSlot.findUnique({ where: { unit_id }, select: { status: true } });
      return {
        success: false,
        code: "UNAVAILABLE" as const,
        status: current?.status ?? null,
        error: current
          ? `Unit ${unit_id} was just ${current.status === "RESERVED" ? "reserved by someone else" : "taken"}. Please choose another unit.`
          : `Unit ${unit_id} no longer exists.`,
      };
    }

    // Keep the request + business permit for the admin's review, and the proof
    // that the terms were agreed to.
    await prisma.$transaction([
      prisma.$executeRawUnsafe(
        `INSERT INTO "SpaceReservation" ("id","unitId","userId","permitUrl","permitName","permitType","permitSize","permitKey","status","createdAt")
         VALUES (gen_random_uuid()::text, $1, $2, $3, $4, $5, $6, $7, 'PENDING', $8::timestamp(3))`,
        unit_id,
        userId,
        permit!.url,
        String(permit!.name || "business-permit").slice(0, 200),
        permit!.type,
        Math.round(Number(permit!.size)),
        permit!.key || null,
        utcText(systemNow()),
      ),
      prisma.termsAcceptance.create({ data: { ...agreement, userId } }),
    ]);

    // 2+3. Notify admins through notify() (preferences + channels honoured)
    await notify("SPACE_RESERVATION", {
      roles: ["ADMIN"],
      title: "New Space Reservation",
      message: `User ${userName} placed a reservation request for Unit ${unit_id} and submitted a business permit for review. The unit status is now RESERVED.`,
      link: "/admindashboard/bookings?tab=reservation",
    });

    // Bell notice for the person who reserved (the email below is the bespoke one).
    await notify("RESERVATION_UPDATE", {
      recipients: [userId],
      title: `Reservation in process · Unit ${unit_id}`,
      message: `Your business permit was submitted. Unit ${unit_id} is held for you while the admin reviews your documents (up to ${RESERVATION_HOLD_LABEL}).`,
      link: "/available-spaces",
      email: false,
    });

    // 4. Notify User via Gmail
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, name: true },
    });

    if (user && user.email) {
      try {
        const { sendMallEmail } = await import("@/lib/mall-email");
        await sendMallEmail(user.email, `We received your reservation for Unit ${unit_id}`, {
          eyebrow: "Space reservation",
          title: "Your reservation is being reviewed",
          message: `Hello ${user.name || "there"}, your business permit was submitted and the unit is held for you while the mall office checks your documents. This takes up to ${RESERVATION_HOLD_LABEL}. We will tell you the decision.`,
          details: [["Unit", unit_id]],
          link: "/available-spaces",
          ctaLabel: "View my reservation",
        });
      } catch (err) {
        console.error("Failed to send User Gmail notification for space reservation:", err);
      }
    }

    revalidatePath("/admindashboard/space-manager");
    revalidatePath("/");
    return { success: true };
  } catch (error) {
    console.error("Error reserving slot:", error);
    return { success: false, error: "Failed to place reservation" };
  }
}

export async function approveReservationAction(unit_id: string, comment?: string, _adminUserId?: string) {
  try {
    const decidedBy = (await requireStaffAny("bookings", "spaces")).id;
    // 1. Fetch current slot to find the reserving user
    const slot = await prisma.areaSlot.findUnique({
      where: { unit_id },
      select: { tenant_id: true }
    });

    // 2. RESERVED → OCCUPIED, only if it is still reserved (not expired / already handled)
    const approved = await auditedIfChanged(
      decidedBy,
      { area: "BOOKINGS", action: "APPROVED", summary: `Approved the reservation of Unit ${unit_id}`, reason: comment?.trim() },
      (tx) => tx.areaSlot.updateMany({ where: { unit_id, status: "RESERVED" }, data: { status: "OCCUPIED" } }),
    );
    if (approved.count === 0) {
      return { success: false, error: `Unit ${unit_id} is no longer reserved. It may have expired or been handled already.` };
    }
    const note = (comment || "").trim().slice(0, 1000);
    await closeReservationRequest(unit_id, slot?.tenant_id, "APPROVED", note, decidedBy);

    // 3. Notify User
    if (slot?.tenant_id) {
      const until = await heldUntil(slot.tenant_id).catch(() => null);
      const limit = until ? ` Do this by ${formatPHDate(until)}, or the unit becomes available to others.` : "";
      await notify("RESERVATION_UPDATE", {
        recipients: [slot.tenant_id],
        title: `Reservation approved ✅ · Unit ${unit_id}`,
        message: note
          ? `Unit ${unit_id} is held for you. Become a tenant online, or bring your documents to the mall office, to open your shop there.${limit} Admin note: ${note}`
          : `Unit ${unit_id} is held for you. Become a tenant online, or bring your documents to the mall office, to open your shop there.${limit}`,
        link: "/account",
        email: false,
      });

      const user = await prisma.user.findUnique({
        where: { id: slot.tenant_id },
        select: { email: true, name: true }
      });

      if (user && user.email) {
        try {
          const { sendMallEmail } = await import("@/lib/mall-email");
          await sendMallEmail(user.email, `Your reservation for Unit ${unit_id} was approved`, {
            eyebrow: "Space reservation",
            title: "Your reservation was approved",
            message: `Hello ${user.name || "there"}, the unit is held for you. To open your shop there, make your account a tenant account: apply online, or bring your documents to the mall office. Open your account to choose and to see what to bring.${limit}`,
            details: [["Unit", unit_id], ["Held until", until && formatPHDate(until)]],
            note: { label: "Note from the mall office", text: note },
            link: "/account",
            ctaLabel: "See my next step",
          });
        } catch (err) {
          console.error("Failed to send space approval email:", err);
        }
      }
    }

    revalidatePath("/admindashboard/space-manager");
    revalidatePath("/");
    return { success: true };
  } catch (error) {
    console.error("Error approving reservation:", error);
    return { success: false, error: "Failed to approve reservation" };
  }
}

export async function rejectReservationAction(unit_id: string, feedback?: string, _adminUserId?: string) {
  try {
    const decidedBy = (await requireStaffAny("bookings", "spaces")).id;
    // The applicant always gets a reason.
    feedback = (feedback || "").trim().slice(0, 1000);
    if (!feedback) return { success: false, error: "Please write a comment so the applicant knows why." };

    // 1. Fetch current slot to find the reserving user
    const slot = await prisma.areaSlot.findUnique({
      where: { unit_id },
      select: { tenant_id: true, floor: true, category: true, updatedAt: true }
    });

    // 2. RESERVED → AVAILABLE, only if it is still reserved
    const released = await auditedIfChanged(
      decidedBy,
      { area: "BOOKINGS", action: "REJECTED", summary: `Rejected the reservation of Unit ${unit_id}`, reason: feedback },
      (tx) => tx.areaSlot.updateMany({ where: { unit_id, status: "RESERVED" }, data: { status: "AVAILABLE", tenant_id: null } }),
    );
    if (released.count === 0) {
      return { success: false, error: `Unit ${unit_id} is no longer reserved. It may have expired or been handled already.` };
    }

    await closeReservationRequest(unit_id, slot?.tenant_id, "REJECTED", feedback, decidedBy);

    // Keep a record in User Manager → Tenant History.
    if (slot?.tenant_id) {
      const { recordRejectedReservation } = await import("@/lib/tenant-history");
      await recordRejectedReservation({
        userId: slot.tenant_id,
        unitId: unit_id,
        floor: slot.floor,
        category: slot.category,
        reservedAt: slot.updatedAt,
        feedback,
        endedById: decidedBy,
      });
    }

    // 3. Notify User
    if (slot?.tenant_id) {
      await notify("RESERVATION_UPDATE", {
        recipients: [slot.tenant_id],
        title: `Reservation declined · Unit ${unit_id}`,
        message: feedback?.trim()
          ? `Your reservation for Unit ${unit_id} was declined. Admin note: ${feedback.trim()}`
          : `Your reservation for Unit ${unit_id} was declined and the unit is available again. Feel free to reserve another space.`,
        link: "/available-spaces",
        email: false,
      });

      const user = await prisma.user.findUnique({
        where: { id: slot.tenant_id },
        select: { email: true, name: true }
      });

      if (user && user.email) {
        try {
          const { sendMallEmail } = await import("@/lib/mall-email");
          await sendMallEmail(user.email, `Your reservation for Unit ${unit_id} was declined`, {
            eyebrow: "Space reservation",
            title: "Your reservation was declined",
            message: `Hello ${user.name || "there"}, the unit is available again. You can reserve another space at any time.`,
            details: [["Unit", unit_id]],
            note: { label: "Reason", text: feedback },
            link: "/available-spaces",
            ctaLabel: "See available spaces",
          });
        } catch (err) {
          console.error("Failed to send space rejection email:", err);
        }
      }
    }

    revalidatePath("/admindashboard/space-manager");
    revalidatePath("/");
    return { success: true };
  } catch (error) {
    console.error("Error rejecting reservation:", error);
    return { success: false, error: "Failed to reject reservation" };
  }
}

export async function deleteAreaSlot(id: string) {
  try {
    const staff = await requireStaffAny("spaces");
    // A space someone is in (or has on hold) can't be deleted out from under them.
    const slot = await prisma.areaSlot.findUnique({ where: { id }, select: { status: true, unit_id: true, base_rent: true, sqm_size: true } });
    if (!slot) return { success: false, error: "This space no longer exists." };
    if (slot.status === "OCCUPIED" || slot.status === "RESERVED") {
      return {
        success: false,
        error: `Unit ${slot.unit_id} is ${slot.status.toLowerCase()}. ${
          slot.status === "RESERVED" ? "Approve or release the reservation" : "Move the tenant out"
        } before deleting it.`,
      };
    }
    const hold = (await unitHolds([slot.unit_id]))[slot.unit_id];
    if (hold) {
      return {
        success: false,
        error: `${unitLock(slot, hold).note} It can't be deleted while a tenant is on it.`,
      };
    }
    const entry = await auditEntry(staff.id, {
      area: "SPACES",
      action: "DELETED",
      targetId: id,
      summary: `Deleted Unit ${slot.unit_id}`,
      changes: auditFacts("before", [
        ["Monthly rent", peso(slot.base_rent)],
        ["Size in sqm", slot.sqm_size],
      ]),
    });
    await prisma.$transaction([prisma.areaSlot.delete({ where: { id } }), prisma.auditLog.create({ data: entry })]);
    revalidatePath("/admindashboard/space-manager");
    revalidatePath("/");
    return { success: true };
  } catch (error) {
    console.error("Error deleting area slot:", error);
    return { success: false, error: "Failed to delete slot" };
  }
}

/**
 * Scans reserved commercial space slots.
 * Automatically rejects reservations unreviewed after the hold window (2 days).
 * Sends an urgent pre-deadline reminder email to admin if <= 6 hours remaining.
 */
export async function processExpiredReservationsAction() {
  try {
    // Also run from public pages and the scheduler: use the current system clock.
    await syncClock();
    await releaseUnusedApprovedUnits().catch((e) => console.error("[approved units] release failed:", e));
    const reservedSlots = await prisma.areaSlot.findMany({
      where: { status: "RESERVED" },
    });

    const now = systemTime();
    const twentyFourHoursMs = RESERVATION_HOLD_MS; // hold window (name kept from the 24h version)
    const eighteenHoursMs = RESERVATION_HOLD_MS - RESERVATION_URGENT_MS;

    for (const slot of reservedSlots) {
      const reservationTime = new Date(slot.updatedAt).getTime();
      const ageMs = now - reservationTime;

      // 1. Check if expired (past the hold window) -> Auto-Reject
      if (ageMs >= twentyFourHoursMs) {
        await prisma.$transaction([
          prisma.areaSlot.update({ where: { unit_id: slot.unit_id }, data: { status: "AVAILABLE", tenant_id: null } }),
          prisma.auditLog.create({
            data: systemEntry({
              area: "BOOKINGS",
              action: "REJECTED",
              summary: `Released the reservation of Unit ${slot.unit_id} automatically`,
              reason: `Not reviewed within ${RESERVATION_HOLD_LABEL}`,
            }),
          }),
        ]);
        await closeReservationRequest(slot.unit_id, slot.tenant_id, "EXPIRED", "Not reviewed within the review window.");

        // 🚨 Notify the reserver, in-app + email, gated by their own prefs
        if (slot.tenant_id) {
          await notify("SPACE_RESERVATION", {
            recipients: [slot.tenant_id],
            title: "Reservation Automatically Released",
            message: `Your reservation for Unit ${slot.unit_id} was automatically released after ${RESERVATION_HOLD_LABEL} without a decision. The unit is back in the available pool. You can submit a new reservation anytime or speak to the leasing desk.`,
            link: "/available-spaces",
          });
        }

        // Notify admins of the auto-rejection
        await notify("SPACE_RESERVATION", {
          roles: ["ADMIN"],
          title: `Reservation Auto-Rejected (${RESERVATION_HOLD_LABEL} Window)`,
          message: `Reservation for Unit ${slot.unit_id} was automatically rejected and returned to available inventory because it wasn't reviewed within ${RESERVATION_HOLD_LABEL}.`,
          link: "/admindashboard/bookings?tab=reservation",
        });
      }
      // 2. Check if approaching deadline (between 18h and 24h old, <= 6 hours left) -> Send Urgent Reminder Email
      else if (ageMs >= eighteenHoursMs && ageMs < twentyFourHoursMs) {
        const hoursLeft = Math.max(1, Math.round((twentyFourHoursMs - ageMs) / (1000 * 60 * 60)));

        // Skip if we already warned about this reservation session
        const existingReminder = await prisma.notification.findFirst({
          where: {
            type: "RESERVATION_EXPIRING",
            message: { contains: slot.unit_id },
            createdAt: { gte: new Date(reservationTime) },
          },
        });

        if (!existingReminder) {
          const unitLabel = `Unit ${slot.unit_id}`;
          const window = `${hoursLeft} hour${hoursLeft === 1 ? "" : "s"}`;

          // Admins: review before the window closes
          await notify("RESERVATION_EXPIRING", {
            roles: ["ADMIN"],
            title: `⚠️ URGENT: ${unitLabel} Reservation Expiring`,
            message: `Space reservation for ${unitLabel} will be automatically rejected in ${window} if no action is taken.`,
            link: "/admindashboard/bookings?tab=reservation",
            dedupeHours: 48,
          });

          // The reserving customer: act now or lose the unit
          if (slot.tenant_id) {
            await notify("RESERVATION_EXPIRING", {
              recipients: [slot.tenant_id],
              title: `⚠️ Your ${unitLabel} Reservation Is Expiring`,
              message: `Your reservation for ${unitLabel} expires in ${window} unless it is confirmed. After that it returns to the available pool.`,
              link: "/available-spaces",
              dedupeHours: 48,
            });
          }
        }
      }
    }

    // No revalidatePath here: every page that shows reservations is a client
    // component that fetches its own data.
    return { success: true };
  } catch (error) {
    console.error("Error processing expired reservations:", error);
    return { success: false, error: "Failed to process reservations" };
  }
}

/**
 * Fetches all currently reserved space slots with reserving user profile details
 * and computed countdown metrics.
 */
export async function getReservedSlotsWithDetailsAction() {
  try {
    await requireStaffAny("bookings", "spaces");
    // 1. Expiry sweeps run in the background after this response (throttled),
    // so the admin never waits on auto-reject writes and emails.
    const { scheduleSweeps } = await import("@/lib/sweeps");
    scheduleSweeps();

    // 2. Query remaining active RESERVED slots. Ones already past the hold
    // window are hidden here; the background sweep releases them.
    const slots = await prisma.areaSlot.findMany({
      where: {
        status: "RESERVED",
        updatedAt: { gt: new Date(systemTime() - RESERVATION_HOLD_MS) },
      },
      orderBy: { updatedAt: "asc" },
    });

    // Business permit of each open request (latest per unit + person).
    const requests = slots.length
      ? await prisma
          .$queryRawUnsafe<
            { unitId: string; userId: string; permitUrl: string | null; permitName: string | null; permitType: string | null; permitSize: number | null; createdAt: Date }[]
          >(
            `SELECT DISTINCT ON ("unitId", "userId") "unitId","userId","permitUrl","permitName","permitType","permitSize","createdAt"
               FROM "SpaceReservation" WHERE "status" = 'PENDING' AND "unitId" = ANY($1::text[])
              ORDER BY "unitId", "userId", "createdAt" DESC`,
            slots.map((s) => s.unit_id),
          )
          .catch(() => [])
      : [];
    const requestOf = new Map(requests.map((r) => [`${r.unitId}::${r.userId}`, r]));

    const userIds = slots.map((s) => s.tenant_id).filter(Boolean) as string[];
    const agreements = userIds.length
      ? await prisma.termsAcceptance.findMany({
          where: { context: "RESERVATION", userId: { in: userIds } },
          orderBy: { acceptedAt: "asc" },
          select: { userId: true, unitId: true, acceptedAt: true },
        })
      : [];
    // Oldest first, so the latest agreement is the one kept.
    const agreedAt = new Map(agreements.map((a) => [`${a.unitId}::${a.userId}`, a.acceptedAt]));
    const users = await prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true, email: true, avatarUrl: true },
    });
    const userMap = new Map(users.map((u) => [u.id, u]));

    const now = systemTime();
    const twentyFourHoursMs = RESERVATION_HOLD_MS; // hold window

    const detailedSlots = slots.map((slot) => {
      const req = slot.tenant_id ? requestOf.get(`${slot.unit_id}::${slot.tenant_id}`) : undefined;
      const reservedAt = new Date(slot.updatedAt);
      const elapsedMs = now - reservedAt.getTime();
      const remainingMs = Math.max(0, twentyFourHoursMs - elapsedMs);
      const hoursRemaining = Math.floor(remainingMs / (1000 * 60 * 60));
      const minutesRemaining = Math.floor((remainingMs % (1000 * 60 * 60)) / (1000 * 60));

      return {
        ...slot,
        reservingUser: slot.tenant_id ? userMap.get(slot.tenant_id) || null : null,
        reservedAt: reservedAt.toISOString(),
        termsAgreedAt: agreedAt.get(`${slot.unit_id}::${slot.tenant_id}`)?.toISOString() ?? null,
        hoursRemaining,
        minutesRemaining,
        remainingFormatted:
          hoursRemaining >= 24
            ? `${Math.floor(hoursRemaining / 24)}d ${hoursRemaining % 24}h`
            : `${hoursRemaining}h ${minutesRemaining}m`,
        isUrgent: remainingMs < RESERVATION_URGENT_MS,
        isWarning: remainingMs >= RESERVATION_URGENT_MS && remainingMs < RESERVATION_WARNING_MS,
        permit: req?.permitUrl
          ? {
              url: req.permitUrl,
              name: req.permitName || "business-permit",
              type: req.permitType || "",
              size: Number(req.permitSize || 0),
              uploadedAt: new Date(req.createdAt).toISOString(),
            }
          : null,
      };
    });

    return { success: true, data: detailedSlots };
  } catch (error) {
    console.error("Error fetching detailed reserved slots:", error);
    return { success: false, error: "Failed to fetch reserved slots" };
  }
}
