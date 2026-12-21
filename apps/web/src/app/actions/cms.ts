"use server";

import { auditChanges } from "@/lib/audit";
import { auditEntry, audited, recordAudit } from "@/lib/audit-server";
import { prisma } from "@srmall/database";
import { revalidatePath } from "next/cache";
import { destroyFile } from "@/lib/upload-server";
import { requireStaff } from "@/lib/auth-server";
import { isShortTiktok, tiktokId, videoProblem } from "@/lib/featured-video";
import { cleanAbout, readAbout, unnamedItem, type AboutPageContent } from "@/lib/about";

/*
 * Server actions can be called by anyone who knows how, whatever page they
 * are on, so the dashboard redirect does not protect them. Every action here
 * that changes the public site checks for a signed-in staff account with the
 * Public-View CMS permission. The public reads stay open.
 */

/** The full link behind a TikTok Share link (vt.tiktok.com/...). Asks TikTok only. */
export async function fullTiktokLinkAction(url: string): Promise<{ success: true; url: string } | { success: false; error: string }> {
  await requireStaff("cms");
  const failed = { success: false as const, error: "Couldn't open this TikTok link. Check that the video is public, or paste the full link from your browser." };
  let next = String(url ?? "").trim();
  try {
    for (let hop = 0; hop < 3 && isShortTiktok(next); hop++) {
      const res = await fetch(next, { redirect: "manual", signal: AbortSignal.timeout(8000) });
      next = new URL(res.headers.get("location") ?? "", next).href;
    }
  } catch {
    return failed;
  }
  // Without the tracking part after "?".
  return tiktokId(next) ? { success: true, url: next.split(/[?#]/)[0] } : failed;
}

// Public View Config Actions
export async function getPublicViewConfigAction() {
  try {
    const config = await prisma.publicViewConfig.findFirst({
      orderBy: { createdAt: "desc" },
    });
    if (!config) return null;
    // This record is served to the public site: never ship the (unused)
    // payment gateway credentials with it. The About Us content is left out too,
    // so hidden sections stay hidden (the page reads it on the server).
    const { paymentGatewayApiKey, paymentGatewayProvider, aboutPage, ...publicConfig } = config;
    // Newer column (raw SQL until the Prisma client is regenerated)
    const extra = await prisma
      .$queryRawUnsafe<{ footerOpeningHours: string | null }[]>(
        `SELECT "footerOpeningHours" FROM "PublicViewConfig" WHERE "id" = $1`,
        config.id,
      )
      .catch(() => []);
    return { ...publicConfig, footerOpeningHours: extra[0]?.footerOpeningHours ?? null };
  } catch (error) {
    console.error("Error fetching public view config:", error);
    return null;
  }
}

/** Website Content editor: the About Us content, hidden sections included. */
export async function getAboutPageAction() {
  try {
    await requireStaff("cms");
    const config = await prisma.publicViewConfig.findFirst({
      orderBy: { createdAt: "desc" },
      select: { aboutPage: true },
    });
    return { success: true as const, data: readAbout(config?.aboutPage) };
  } catch (error) {
    console.error("Error fetching the About Us content:", error);
    return { success: false as const, error: "Couldn't load the About Us content." };
  }
}

export async function updatePublicViewConfigAction(
  data: {
    logoUrl?: string | null;
    companyName?: string | null;
    contactEmail?: string | null;
    contactPhone?: string | null;
    contactAddress?: string | null;
    heroTitle?: string | null;
    heroSubtitle?: string | null;
    heroBgUrl?: string | null;
    heroBadge?: string | null;
    heroOverlayDark?: number;
    featuredVideoUrl?: string | null;
    videoTitle?: string | null;
    videoDescription?: string | null;
    productsTitle?: string | null;
    productsDescription?: string | null;
    videoCtaLabel?: string | null;
    directoryTitle?: string | null;
    directoryDescription?: string | null;
    spacesTitle?: string | null;
    spacesDescription?: string | null;
    venueEyebrow?: string | null;
    venueTitle?: string | null;
    venueDescription?: string | null;
    venueImageUrl?: string | null;
    venueImageAlt?: string | null;
    reviewsTitle?: string | null;
    reviewsDescription?: string | null;
    locationTitle?: string | null;
    aboutTitle?: string | null;
    aboutDescription?: string | null;
    aboutImageUrl?: string | null;
    contactTitle?: string | null;
    contactDescription?: string | null;
    themeColor?: string | null;
    googleMapsEmbedUrl?: string | null;
    googleMapsApiKey?: string | null;
    paymentGatewayProvider?: string | null;
    paymentGatewayApiKey?: string | null;
    footerDescription?: string | null;
    footerInstagram?: string | null;
    footerFacebook?: string | null;
    footerWebsite?: string | null;
    footerCopyrightText?: string | null;
    footerAddress?: string | null;
    footerPhone?: string | null;
    footerEmail?: string | null;
    footerOpeningHours?: string | null;
    /** Left out: the saved About Us content stays as it is. */
    aboutPage?: AboutPageContent | null;
  },
  adminId?: string,
) {
  const staff = await requireStaff("cms");
  try {
    // Same record the getter returns (newest), so a save always lands where it is read.
    const existingConfig = await prisma.publicViewConfig.findFirst({
      orderBy: { createdAt: "desc" },
    });
    const {
      id,
      createdAt,
      updatedAt,
      paymentGatewayApiKey,
      paymentGatewayProvider,
      footerOpeningHours,
      aboutPage,
      ...updateData
    } = data as any;
    if (updateData.featuredVideoUrl !== undefined) {
      updateData.featuredVideoUrl = String(updateData.featuredVideoUrl ?? "").trim();
      const problem = videoProblem(updateData.featuredVideoUrl);
      if (problem) throw new Error(problem);
    }
    if (aboutPage) {
      const content = cleanAbout(aboutPage);
      if (unnamedItem(content)) throw new Error("Every service and feature needs a name.");
      updateData.aboutPage = content;
    }
    const saveOpeningHours = (configId: string) =>
      footerOpeningHours === undefined
        ? Promise.resolve()
        : prisma.$executeRawUnsafe(
            `UPDATE "PublicViewConfig" SET "footerOpeningHours" = $2 WHERE "id" = $1`,
            configId,
            String(footerOpeningHours || "").trim().slice(0, 200) || null,
          );

    // The fields that differ from what is saved. Keys and long content are only named.
    const saved = (existingConfig ?? {}) as Record<string, unknown>;
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const hidden = (key: string, value: unknown) => /key|secret|token/i.test(key) || (value !== null && typeof value === "object");
    const changes = auditChanges(
      Object.entries(updateData as Record<string, unknown>)
        .filter(([key, value]) => value !== undefined && !same(saved[key], value))
        .map(([key, value]): [string, string, string] =>
          hidden(key, value) ? [key, "As before", "Changed"] : [key, String(saved[key] ?? ""), String(value ?? "")],
        ),
    );
    const note = async () => {
      if (changes.length) {
        await recordAudit(staff.id, { area: "WEBSITE", action: "CHANGED", summary: "Changed the website content", changes });
      }
    };

    if (existingConfig) {
      const updatedConfig = await prisma.publicViewConfig.update({
        where: { id: existingConfig.id },
        data: {
          ...updateData,
          updatedAt: new Date(),
        },
      });
      await saveOpeningHours(updatedConfig.id);
      await note();
      revalidatePath("/admindashboard/public-view-cms");
      revalidatePath("/");
      revalidatePath("/about");
      return updatedConfig;
    } else {
      const newConfig = await prisma.publicViewConfig.create({
        data: updateData,
      });
      await saveOpeningHours(newConfig.id);
      await note();
      revalidatePath("/admindashboard/public-view-cms");
      revalidatePath("/");
      revalidatePath("/about");
      return newConfig;
    }
  } catch (error) {
    console.error("Error updating public view config:", error);
    throw new Error("Failed to update public view config");
  }
}

// Carousel Actions
export async function getPublicViewCarouselAction() {
  try {
    const carouselItems = await prisma.publicViewCarousel.findMany({
      where: { isActive: true },
      orderBy: { priority: "desc" },
    });
    return carouselItems;
  } catch (error) {
    console.error("Error fetching carousel items:", error);
    return [];
  }
}

export async function getAllCarouselItemsAction() {
  try {
    await requireStaff("cms");
    const carouselItems = await prisma.publicViewCarousel.findMany({
      orderBy: { priority: "desc" },
    });
    return carouselItems;
  } catch (error) {
    console.error("Error fetching all carousel items:", error);
    return [];
  }
}

export async function createCarouselItemAction(
  data: {
    title: string;
    description: string;
    imageUrl: string;
    linkUrl?: string;
    isActive?: boolean;
    priority?: number;
    startDate?: Date;
    endDate?: Date;
    storageKey?: string;
  },
  adminId?: string,
) {
  const staff = await requireStaff("cms");
  try {
    const carouselItem = await audited(
      staff.id,
      { area: "WEBSITE", action: "CREATED", summary: `Added the home page slide "${data.title}"` },
      prisma.publicViewCarousel.create({ data }),
    );
    revalidatePath("/admindashboard/public-view-cms");
    revalidatePath("/");
    return carouselItem;
  } catch (error) {
    console.error("Error creating carousel item:", error);
    throw new Error("Failed to create carousel item");
  }
}

export async function updateCarouselItemAction(
  id: string,
  data: {
    title?: string;
    description?: string;
    imageUrl?: string;
    linkUrl?: string;
    isActive?: boolean;
    priority?: number;
    startDate?: Date;
    endDate?: Date;
    storageKey?: string;
  },
) {
  const staff = await requireStaff("cms");
  try {
    const before = await prisma.publicViewCarousel.findUniqueOrThrow({ where: { id } });
    const updatedItem = await audited(
      staff.id,
      {
        area: "WEBSITE",
        action: "CHANGED",
        targetId: id,
        summary: `Changed the home page slide "${before.title}"`,
        changes: auditChanges([
          ["Title", before.title, data.title ?? before.title],
          ["Description", before.description, data.description ?? before.description],
          ["Link", before.linkUrl, data.linkUrl ?? before.linkUrl],
          ["Shown", before.isActive, data.isActive ?? before.isActive],
          ["Picture or video", "As before", data.imageUrl && data.imageUrl !== before.imageUrl ? "Replaced" : "As before"],
        ]),
      },
      prisma.publicViewCarousel.update({
        where: { id },
        data: {
          ...data,
          updatedAt: new Date(),
        },
      }),
    );
    revalidatePath("/admindashboard/public-view-cms");
    revalidatePath("/");
    return updatedItem;
  } catch (error) {
    console.error("Error updating carousel item:", error);
    throw new Error("Failed to update carousel item");
  }
}

export async function deleteCarouselItemAction(id: string) {
  const staff = await requireStaff("cms");
  try {
    const item = await prisma.publicViewCarousel.findUnique({ where: { id } });
    if (item?.storageKey) {
      await destroyFile(item.storageKey);
    }

    const entry = await auditEntry(staff.id, {
      area: "WEBSITE",
      action: "DELETED",
      targetId: id,
      summary: `Deleted the home page slide "${item?.title || "Untitled"}"`,
    });
    await prisma.$transaction([prisma.publicViewCarousel.delete({ where: { id } }), prisma.auditLog.create({ data: entry })]);
    revalidatePath("/admindashboard/public-view-cms");
    revalidatePath("/");
    return true;
  } catch (error) {
    console.error("Error deleting carousel item:", error);
    throw new Error("Failed to delete carousel item");
  }
}

export async function toggleCarouselItemAction(id: string) {
  const staff = await requireStaff("cms");
  try {
    const item = await prisma.publicViewCarousel.findUnique({
      where: { id },
    });

    if (!item) {
      throw new Error("Carousel item not found");
    }

    const updatedItem = await audited(
      staff.id,
      { area: "WEBSITE", action: "CHANGED", targetId: id, summary: `${item.isActive ? "Hid" : "Showed"} the home page slide "${item.title}"` },
      prisma.publicViewCarousel.update({
        where: { id },
        data: {
          isActive: !item.isActive,
          updatedAt: new Date(),
        },
      }),
    );

    revalidatePath("/admindashboard/public-view-cms");
    revalidatePath("/");
    return updatedItem;
  } catch (error) {
    console.error("Error toggling carousel item:", error);
    throw new Error("Failed to toggle carousel item");
  }
}
