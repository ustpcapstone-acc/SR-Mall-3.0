/**
 * Server only: the database steps behind shop orders. Nothing here checks who
 * is asking, so callers must do that first.
 */
import { systemNow } from "@/lib/clock";
import { randomBytes } from "crypto";
import { prisma, type Prisma } from "@srmall/database";
import { notify } from "@/lib/notify";
import { stockCount } from "@/lib/products";
import { DEFAULT_PAYMENT_SETTINGS, orderMessages, todayPH, type OrderOffer, type ShopPaymentSettingsData } from "@/lib/shop-orders";

type Tx = Prisma.TransactionClient;

/** A rule the shop or the shopper broke, worded for them. */
export class OrderError extends Error {}

export function orderNumber(now = systemNow()) {
  const ymd = new Date(now.getTime() + 8 * 3600_000).toISOString().slice(2, 10).replace(/-/g, "");
  return `ORD-${ymd}-${randomBytes(3).toString("hex").toUpperCase()}`;
}

/** The shop's settings, or the starting ones when it never saved any. */
export async function readPaymentSettings(tenantId: string, db: Pick<Tx, "shopPaymentSettings"> = prisma): Promise<ShopPaymentSettingsData> {
  const row = await db.shopPaymentSettings.findUnique({ where: { tenantId } });
  return row
    ? {
        gcashName: row.gcashName,
        gcashNumber: row.gcashNumber,
        qrUrl: row.qrUrl,
        qrKey: row.qrKey,
        downPaymentPercent: row.downPaymentPercent,
        autoReply: row.autoReply,
        acceptReservations: row.acceptReservations,
        pickupDays: row.pickupDays,
        graceDays: row.graceDays,
        refundDown: row.refundDown,
      }
    : { ...DEFAULT_PAYMENT_SETTINGS };
}

export async function logOrder(tx: Tx, orderId: string, action: string, actor: { id: string | null; name: string | null }, note?: string | null) {
  await tx.shopOrderLog.create({ data: { orderId, action, actorId: actor.id, actorName: actor.name, note: note?.slice(0, 500) ?? null, createdAt: systemNow() } });
}

/**
 * Add `delta` pieces to a product's stock (negative takes them off). The shop's
 * product list is read with a lock, so two orders can't both take the last
 * piece. A product the shop doesn't count is left alone. Returns the stock
 * before and after, or null when nothing was counted.
 */
export async function adjustStock(
  tx: Tx,
  shop: { tenantId: string; shopId: string | null },
  productId: string,
  delta: number,
): Promise<{ before: number; after: number } | null> {
  const table = shop.shopId ? "UnitShop" : "Tenant";
  const id = shop.shopId ?? shop.tenantId;
  const rows = await tx.$queryRawUnsafe<{ products: unknown }[]>(`SELECT "products" FROM "${table}" WHERE "id" = $1 FOR UPDATE`, id);
  const products = Array.isArray(rows[0]?.products) ? (rows[0].products as Record<string, unknown>[]) : [];
  const at = products.findIndex((p) => p?.id === productId);
  if (at < 0) throw new OrderError("This product is no longer in the shop.");
  const before = stockCount(products[at] as { stock?: number | null });
  if (before === null) return null;
  const after = before + delta;
  if (after < 0) throw new OrderError(`Only ${before} left, so this can't be approved. Reject it, or correct your stock first.`);
  const next = products.map((p, i) => (i === at ? { ...p, stock: after, stock_rev: (Math.floor(Number(p.stock_rev)) || 0) + 1 } : p));
  await tx.$executeRawUnsafe(`UPDATE "${table}" SET "products" = $1::jsonb, "updatedAt" = now() WHERE "id" = $2`, JSON.stringify(next), id);
  return { before, after };
}

/** Unpaid orders past their time become Expired. Run before orders are read or made. */
export async function expireOrders(now = systemNow()) {
  await remindPickups(now).catch((e) => console.error("[SHOP_ORDER] reminder", e));
  const gone = await prisma.shopOrder.findMany({ where: { status: "AWAITING_PAYMENT", expiresAt: { lt: now } }, select: { id: true } });
  if (!gone.length) return 0;
  await prisma.$transaction(async (tx) => {
    const done = await tx.shopOrder.updateMany({
      where: { id: { in: gone.map((g) => g.id) }, status: "AWAITING_PAYMENT" },
      data: { status: "EXPIRED", decidedAt: now },
    });
    if (done.count) {
      await tx.shopOrderLog.createMany({
        data: gone.map((g) => ({ orderId: g.id, action: "EXPIRED", note: "No receipt was sent in time.", createdAt: now })),
      });
    }
  });
  return gone.length;
}

/**
 * On the pickup date, tell the shopper and the shop once. There is no scheduled
 * job: this runs whenever orders are read or made.
 */
export async function remindPickups(now = systemNow()) {
  const due = await prisma.shopOrder.findMany({
    where: { status: { in: ["RESERVED", "PAID"] }, pickupDate: todayPH(now.getTime()), pickupReminderAt: null },
    take: 20,
  });
  for (const order of due) {
    // Claimed first, so two people opening orders don't send it twice.
    const claimed = await prisma.shopOrder.updateMany({ where: { id: order.id, pickupReminderAt: null }, data: { pickupReminderAt: now } });
    if (!claimed.count) continue;
    const shop = await prisma.tenant.findUnique({ where: { id: order.tenantId }, select: { userId: true } });
    await tellShopper(order.customerId, "Pickup today", orderMessages.pickupToday(order));
    if (shop) await tellShop(shop.userId, "Pickup today", `${order.customerName || "A shopper"} is set to pick up order ${order.orderNumber}: ${order.quantity} x ${order.productName}.`);
  }
}

/** A line posted in a chat as the shop, optionally with buttons. */
export async function postShopMessage(conversationId: string | null | undefined, ownerUserId: string, content: string, offer?: OrderOffer | null) {
  if (!conversationId) return null;
  const message = await prisma.message.create({
    data: { conversationId, senderId: ownerUserId, content, ...(offer && { offer: offer as unknown as Prisma.InputJsonValue }) },
    include: { sender: { select: { email: true, name: true, avatarUrl: true } } },
  });
  await prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } }).catch(() => {});
  return message;
}

/** In-app notices about orders. */
export const tellShop = (ownerUserId: string, title: string, message: string) =>
  notify("ORDER_UPDATE", { recipients: [ownerUserId], title, message, link: "/tenantdashboard/orders", email: false });

export const tellShopper = (userId: string, title: string, message: string) =>
  notify("ORDER_UPDATE", { recipients: [userId], title, message, link: "/account/orders", email: false });
