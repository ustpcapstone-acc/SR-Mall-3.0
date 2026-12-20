"use server";

/**
 * Shop reservations and payments. A shopper reserves or buys a product from the
 * chat, pays the shop by GCash and sends the receipt; the shop checks it under
 * Orders. This copies the rent advance payment: choose, pay, send proof, the
 * other side approves or rejects. Approving takes the pieces off the stock.
 */
import { auditChanges, type AuditAction, type AuditChange } from "@/lib/audit";
import { logSpace } from "@/lib/space-log-server";
import { systemNow, systemTime } from "@/lib/clock";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@srmall/database";
import { requireAccount } from "@/lib/action-guard";
import { AccessDenied } from "@/lib/auth-server";
import { requireTenant } from "@/lib/workspace-server";
import { findShop, shopKey } from "@/lib/shops";
import { isListed, isOutOfStock, stockCount } from "@/lib/products";
import { isOwnUpload } from "@/lib/payment-proof";
import { privateFileUrl } from "@/lib/upload-server";
import { TERMS_ERROR } from "@/lib/terms";
import {
  MAX_OPEN_ORDERS,
  MAX_QUANTITY,
  ORDER_HOURS,
  OPEN_ORDER,
  ORDER_PROOF_FOLDER,
  RESEND_ORDER_DAYS,
  canTakeOrders,
  checkPaymentSettings,
  checkPickupDate,
  isNotPickedUp,
  moneyReceived,
  normalizeGcashNumber,
  refundFor,
  showDay,
  todayPH,
  maxQuantity,
  orderAmounts,
  orderMessages,
  parsePrice,
  peso,
  type OrderOffer,
  type OrderStatus,
  type PaymentType,
  type ShopPaymentSettingsData,
} from "@/lib/shop-orders";
import {
  OrderError,
  adjustStock,
  expireOrders,
  logOrder,
  orderNumber,
  postShopMessage,
  readPaymentSettings,
  tellShop,
  tellShopper,
} from "@/lib/shop-orders-server";

type Fail = { success: false; error: string };
const fail = (error: string): Fail => ({ success: false, error });

function failed(e: unknown, fallback: string): Fail {
  if (e instanceof AccessDenied || e instanceof OrderError) return fail(e.message);
  console.error("[SHOP_ORDER]", e);
  return fail(fallback);
}

const cloudName = () => process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME;

// ─── The shopper ─────────────────────────────────────────────────────────────

export type RefundInfo = { status: "DUE" | "SENT"; amount: number; number: string | null; reference: string | null };

const refundOf = (o: { refundStatus: string | null; refundAmount: number | null; refundNumber: string | null; refundRef: string | null }): RefundInfo | null =>
  o.refundStatus === "DUE" || o.refundStatus === "SENT"
    ? { status: o.refundStatus, amount: o.refundAmount ?? 0, number: o.refundNumber, reference: o.refundRef }
    : null;

export type ShopperOrder = {
  id: string;
  orderNumber: string;
  /** The shop's public id and the product, to open the order again. */
  shopId: string;
  productId: string;
  shopName: string;
  productName: string;
  quantity: number;
  paymentType: PaymentType;
  total: number;
  amountDue: number;
  status: OrderStatus;
  rejectReason: string | null;
  expiresAt: string;
  createdAt: string;
  pickupDate: string | null;
  /** The rules this order was made under. */
  graceDays: number;
  refundDown: boolean;
  refund: RefundInfo | null;
  /** Where to pay. Only while the shopper still has to pay. */
  pay: { gcashName: string; gcashNumber: string; qrUrl: string | null } | null;
};

export type OrderChoice = {
  shopName: string;
  productName: string;
  unitPrice: number;
  /** How many can be asked for. */
  maxQuantity: number;
  stock: number | null;
  downPercent: number;
  pickupDays: number;
  graceDays: number;
  refundDown: boolean;
  /** An order the shopper already started for this product. */
  open: ShopperOrder | null;
};

/** The signed-in shopper, with the name shown to the shop. */
async function requireShopper() {
  const account = await requireAccount();
  if (account.type === "ADMIN") throw new AccessDenied("Sign in with a shopper account to order.");
  if (account.isBlacklisted) throw new AccessDenied("Your account is restricted. Please contact the management office.");
  const user = await prisma.user.findUnique({ where: { id: account.id }, select: { name: true } });
  return { ...account, name: user?.name ?? null };
}

type OrderRow = NonNullable<Awaited<ReturnType<typeof prisma.shopOrder.findUnique>>>;

/** An order as the shopper sees it, with where to pay while that is needed. */
async function toShopperOrder(order: OrderRow, shopName: string, settings?: ShopPaymentSettingsData): Promise<ShopperOrder> {
  const needsPay = order.status === "AWAITING_PAYMENT" || order.status === "REJECTED";
  const s = needsPay ? (settings ?? (await readPaymentSettings(order.tenantId))) : null;
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    shopId: order.shopId ?? order.tenantId,
    productId: order.productId,
    shopName,
    productName: order.productName,
    quantity: order.quantity,
    paymentType: order.paymentType as PaymentType,
    total: order.total,
    amountDue: order.amountDue,
    status: order.status as OrderStatus,
    rejectReason: order.rejectReason,
    expiresAt: order.expiresAt.toISOString(),
    createdAt: order.createdAt.toISOString(),
    pickupDate: order.pickupDate,
    graceDays: order.graceDays ?? 2,
    refundDown: order.refundDown ?? true,
    refund: refundOf(order),
    pay: s ? { gcashName: s.gcashName, gcashNumber: s.gcashNumber, qrUrl: s.qrUrl } : null,
  };
}

/** A shop and product that can be ordered now, or why not. */
async function orderable(shopId: string, productId: string) {
  const shop = await findShop(String(shopId));
  if (!shop || shop.status !== "ACTIVE") throw new OrderError("This shop isn't available right now.");
  const product = (Array.isArray(shop.products) ? (shop.products as Record<string, any>[]) : []).find((p) => p?.id === productId);
  if (!product || !isListed(product)) throw new OrderError("This product is no longer available.");
  const settings = await readPaymentSettings(shop.tenantId);
  if (!canTakeOrders(settings)) throw new OrderError("This shop isn't taking reservations right now. Send them a message instead.");
  if (isOutOfStock(product)) throw new OrderError("This product is out of stock.");
  const unitPrice = parsePrice(product.price);
  if (!unitPrice) throw new OrderError("This product has no price yet. Ask the shop in the chat.");
  return { shop, product, settings, unitPrice, name: String(product.name || "this item").slice(0, 120) };
}

/** An order the shopper can still work on for this product. */
async function findOpenOrder(customerId: string, tenantId: string, shopId: string | null, productId: string) {
  const since = new Date(systemTime() - RESEND_ORDER_DAYS * 86400000);
  return prisma.shopOrder.findFirst({
    where: {
      customerId,
      tenantId,
      shopId,
      productId,
      OR: [{ status: { in: ["AWAITING_PAYMENT", "CHECKING"] } }, { status: "REJECTED", decidedAt: { gte: since } }],
    },
    orderBy: { createdAt: "desc" },
  });
}

/** What the shopper can choose for a product, and an order they already started. */
export async function getOrderChoiceAction(shopId: string, productId: string): Promise<{ success: true; data: OrderChoice } | Fail> {
  try {
    const account = await requireShopper();
    await expireOrders();
    const { shop, product, settings, unitPrice, name } = await orderable(shopId, productId);
    if (shop.ownerUserId === account.id) throw new OrderError("This is your own shop.");
    const open = await findOpenOrder(account.id, shop.tenantId, shopKey(shop), productId);
    return {
      success: true,
      data: {
        shopName: shop.shopName,
        productName: name,
        unitPrice,
        maxQuantity: maxQuantity(product),
        stock: stockCount(product),
        downPercent: settings.downPaymentPercent,
        pickupDays: settings.pickupDays,
        graceDays: settings.graceDays,
        refundDown: settings.refundDown,
        open: open ? await toShopperOrder(open, shop.shopName, settings) : null,
      },
    };
  } catch (e) {
    return failed(e, "Couldn't open the order. Please try again.");
  }
}

/** Start an order, or change the one still waiting for payment. */
export async function createOrderAction(form: {
  shopId: string;
  productId: string;
  quantity: number;
  type: PaymentType;
  pickupDate: string;
  conversationId?: string | null;
}): Promise<{ success: true; order: ShopperOrder } | Fail> {
  try {
    const account = await requireShopper();
    await expireOrders();
    const { shop, product, settings, unitPrice, name } = await orderable(form?.shopId, form?.productId);
    if (shop.ownerUserId === account.id) throw new OrderError("This is your own shop.");
    const quantity = Number(form?.quantity);
    const type: PaymentType = form?.type === "DOWN" ? "DOWN" : "FULL";
    const most = maxQuantity(product);
    if (!Number.isInteger(quantity) || quantity < 1) throw new OrderError("Choose how many you want.");
    if (quantity > most) throw new OrderError(most < MAX_QUANTITY ? `Only ${most} left. Choose ${most} or fewer.` : `You can order up to ${MAX_QUANTITY}.`);
    const badDate = checkPickupDate(form?.pickupDate, settings.pickupDays);
    if (badDate) throw new OrderError(badDate);
    const pickup = { pickupDate: form.pickupDate, graceDays: settings.graceDays, refundDown: settings.refundDown };
    const amounts = orderAmounts(unitPrice, quantity, type, settings.downPaymentPercent);
    const key = shopKey(shop);

    // The chat this order belongs to: the one the shopper is in with this shop.
    let conversationId: string | null = null;
    if (form?.conversationId) {
      const chat = await prisma.conversation.findFirst({
        where: { id: String(form.conversationId), shopId: key, OR: [{ userId: account.id }, { targetId: account.id }] },
        select: { id: true },
      });
      conversationId = chat?.id ?? null;
    }
    conversationId ??=
      (await prisma.conversation.findFirst({ where: { shopId: key, userId: account.id, targetId: shop.ownerUserId }, select: { id: true } }))?.id ?? null;

    const open = await findOpenOrder(account.id, shop.tenantId, key, form.productId);
    if (open?.status === "CHECKING") throw new OrderError("Your receipt for this item is waiting for the shop to check.");

    const order = await prisma.$transaction(async (tx) => {
      if (open) {
        // The same order, changed: new quantity and amount, and a fresh time to pay.
        const updated = await tx.shopOrder.updateMany({
          where: { id: open.id, status: open.status },
          data: {
            quantity,
            paymentType: type,
            total: amounts.total,
            amountDue: amounts.amountDue,
            unitPrice,
            ...pickup,
            expiresAt: new Date(systemTime() + ORDER_HOURS * 3600_000),
          },
        });
        if (!updated.count) throw new OrderError("This order just changed. Close this and try again.");
        return tx.shopOrder.findUniqueOrThrow({ where: { id: open.id } });
      }
      const openCount = await tx.shopOrder.count({ where: { customerId: account.id, status: { in: OPEN_ORDER } } });
      if (openCount >= MAX_OPEN_ORDERS) throw new OrderError(`You already have ${MAX_OPEN_ORDERS} orders waiting. Finish or cancel one first.`);
      const made = await tx.shopOrder.create({
        data: {
          orderNumber: orderNumber(),
          createdAt: systemNow(),
          tenantId: shop.tenantId,
          shopId: key,
          productId: form.productId,
          productName: name,
          unitPrice,
          quantity,
          paymentType: type,
          total: amounts.total,
          amountDue: amounts.amountDue,
          customerId: account.id,
          customerName: account.name || null,
          conversationId,
          ...pickup,
          expiresAt: new Date(systemTime() + ORDER_HOURS * 3600_000),
        },
      });
      await logOrder(tx, made.id, "CREATED", { id: account.id, name: account.name || null });
      return made;
    });

    if (!open) {
      after(async () => {
        await postShopMessage(order.conversationId, shop.ownerUserId, orderMessages.created(order));
      });
    }
    return { success: true, order: await toShopperOrder(order, shop.shopName, settings) };
  } catch (e) {
    return failed(e, "Couldn't start the order. Please try again.");
  }
}

async function shopperOrder(orderId: string, customerId: string) {
  const order = await prisma.shopOrder.findFirst({ where: { id: String(orderId), customerId } });
  if (!order) throw new OrderError("This order no longer exists.");
  return order;
}

const shopNameOf = async (order: { tenantId: string; shopId: string | null }) =>
  (await findShop(order.shopId ?? order.tenantId))?.shopName ?? "The shop";

const ownerOf = async (tenantId: string) =>
  (await prisma.tenant.findUnique({ where: { id: tenantId }, select: { userId: true } }))?.userId ?? null;

/** The shopper's receipt for an order, to be checked by the shop. */
export async function submitOrderProofAction(
  orderId: string,
  proof: { url: string; storageKey: string; referenceNo?: string; acceptedTerms?: boolean },
): Promise<{ success: true } | Fail> {
  try {
    if (proof?.acceptedTerms !== true) return fail(TERMS_ERROR);
    const account = await requireShopper();
    await expireOrders();
    const order = await shopperOrder(orderId, account.id);
    if (!isOwnUpload(proof.url, proof.storageKey, ORDER_PROOF_FOLDER, cloudName())) return fail("Upload the picture of your receipt again.");
    const reference = String(proof.referenceNo ?? "").trim().slice(0, 60) || null;

    await prisma.$transaction(async (tx) => {
      const sent = await tx.shopOrder.updateMany({
        where: { id: order.id, customerId: account.id, status: { in: ["AWAITING_PAYMENT", "REJECTED"] } },
        data: { status: "CHECKING", proofUrl: proof.url, proofKey: proof.storageKey, referenceNo: reference, rejectReason: null, proofAt: systemNow() },
      });
      if (!sent.count) throw new OrderError("This order can't take a receipt now. It may have expired or been cancelled.");
      await logOrder(tx, order.id, "PROOF_SENT", { id: account.id, name: account.name || null });
    });

    const owner = await ownerOf(order.tenantId);
    after(async () => {
      if (!owner) return;
      await postShopMessage(order.conversationId, owner, orderMessages.proof(order));
      await tellShop(owner, "Receipt to check", `${order.customerName || "A shopper"} sent a receipt for order ${order.orderNumber}: ${order.quantity} x ${order.productName}, ${peso(order.amountDue)}.`);
    });
    revalidatePath("/tenantdashboard/orders");
    return { success: true };
  } catch (e) {
    return failed(e, "Couldn't send your receipt. Please try again.");
  }
}

/** Where the shopper wants a refund sent. */
export async function saveRefundNumberAction(orderId: string, number: string): Promise<{ success: true } | Fail> {
  try {
    const account = await requireAccount();
    const order = await shopperOrder(orderId, account.id);
    const checked = normalizeGcashNumber(number);
    if (!checked) return fail("Enter a Philippine mobile number, like 0917 123 4567.");
    const user = await prisma.user.findUnique({ where: { id: account.id }, select: { name: true } });
    await prisma.$transaction(async (tx) => {
      const done = await tx.shopOrder.updateMany({ where: { id: order.id, customerId: account.id, refundStatus: "DUE" }, data: { refundNumber: checked } });
      if (!done.count) throw new OrderError("This order isn't waiting for a refund.");
      await logOrder(tx, order.id, "REFUND_NUMBER", { id: account.id, name: user?.name ?? null });
    });
    const owner = await ownerOf(order.tenantId);
    after(async () => {
      if (owner) await tellShop(owner, "Refund to send", `${order.customerName || "A shopper"} gave a GCash number for the refund of order ${order.orderNumber}.`);
    });
    revalidatePath("/tenantdashboard/orders");
    return { success: true };
  } catch (e) {
    return failed(e, "Couldn't save your number.");
  }
}

/** The shopper gives up an order that isn't paid yet. */
export async function cancelMyOrderAction(orderId: string): Promise<{ success: true } | Fail> {
  try {
    const account = await requireShopper();
    const order = await shopperOrder(orderId, account.id);
    await prisma.$transaction(async (tx) => {
      const done = await tx.shopOrder.updateMany({
        where: { id: order.id, customerId: account.id, status: { in: ["AWAITING_PAYMENT", "REJECTED"] } },
        data: { status: "CANCELLED", decidedAt: systemNow() },
      });
      if (!done.count) throw new OrderError("This order can't be cancelled now. Ask the shop in the chat.");
      await logOrder(tx, order.id, "CANCELLED", { id: account.id, name: account.name || null }, "Cancelled by the shopper.");
    });
    revalidatePath("/tenantdashboard/orders");
    return { success: true };
  } catch (e) {
    return failed(e, "Couldn't cancel the order.");
  }
}

/** The shopper's recent orders, newest first. */
export async function listMyOrdersAction(): Promise<{ success: true; data: ShopperOrder[] } | Fail> {
  try {
    // A restricted account can still see its orders and any refund owed to it.
    const account = await requireAccount();
    await expireOrders();
    const rows = await prisma.shopOrder.findMany({ where: { customerId: account.id }, orderBy: { createdAt: "desc" }, take: 200 });
    const names = new Map<string, string>();
    for (const r of rows) {
      const key = r.shopId ?? r.tenantId;
      if (!names.has(key)) names.set(key, await shopNameOf(r));
    }
    return { success: true, data: await Promise.all(rows.map((r) => toShopperOrder(r, names.get(r.shopId ?? r.tenantId)!))) };
  } catch (e) {
    return failed(e, "Couldn't load your orders.");
  }
}

// ─── The chat reply that offers the order ────────────────────────────────────

export type ChatReply = {
  id: string;
  content: string;
  imageUrl: string | null;
  offer: OrderOffer | null;
  conversationId: string;
  senderId: string;
  createdAt: string;
  sender: { email: string; name: string | null; avatarUrl: string | null };
} | null;

/**
 * After a shopper sends an inquiry about a product, the shop's automatic reply:
 * what is in stock, with "Reserve it" and "Pay in full" when the shop takes
 * reservations. Either part can be switched off by the shop.
 */
export async function postProductReplyAction(shopId: string, productId: string, conversationId: string): Promise<{ success: true; message: ChatReply } | Fail> {
  try {
    const account = await requireShopper();
    const [shop, chat] = await Promise.all([
      findShop(String(shopId)),
      prisma.conversation.findFirst({ where: { id: String(conversationId), OR: [{ userId: account.id }, { targetId: account.id }] }, select: { id: true, shopId: true } }),
    ]);
    if (!shop || shop.status !== "ACTIVE" || !chat || chat.shopId !== shopKey(shop)) return { success: true, message: null };
    const product = (Array.isArray(shop.products) ? (shop.products as Record<string, any>[]) : []).find((p) => p?.id === productId);
    if (!product || !isListed(product)) return { success: true, message: null };

    const settings = await readPaymentSettings(shop.tenantId);
    const name = String(product.name || "this item").slice(0, 120);
    const out = isOutOfStock(product);
    const offered = canTakeOrders(settings) && !out && !!parsePrice(product.price);
    const n = stockCount(product);

    let content: string;
    if (settings.autoReply) {
      const availability = out ? "is currently out of stock" : n === null ? "is in stock" : `has ${n} ${n === 1 ? "piece" : "pieces"} available`;
      content = `${name.charAt(0).toUpperCase()}${name.slice(1)} ${availability}${out ? ". You can ask the shop when it will be restocked." : "."} The shop will reply to you here soon.`;
    } else if (offered) {
      content = `You can reserve or pay for ${name} here, or wait for the shop to reply.`;
    } else {
      return { success: true, message: null };
    }

    const offer: OrderOffer | null = offered ? { type: "ORDER", shopId: shop.id, productId, name } : null;
    const message = await postShopMessage(chat.id, shop.ownerUserId, content, offer);
    if (!message) return { success: true, message: null };
    return {
      success: true,
      message: {
        id: message.id,
        content: message.content,
        imageUrl: null,
        offer,
        conversationId: message.conversationId,
        senderId: message.senderId,
        createdAt: message.createdAt.toISOString(),
        sender: { email: message.sender.email, name: message.sender.name, avatarUrl: message.sender.avatarUrl },
      },
    };
  } catch (e) {
    return failed(e, "Couldn't post the reply.");
  }
}

// ─── The shop ────────────────────────────────────────────────────────────────

export type TenantOrder = {
  id: string;
  orderNumber: string;
  shopName: string;
  productName: string;
  quantity: number;
  paymentType: PaymentType;
  total: number;
  amountDue: number;
  status: OrderStatus;
  customerName: string | null;
  referenceNo: string | null;
  rejectReason: string | null;
  hasProof: boolean;
  proofAt: string | null;
  createdAt: string;
  decidedAt: string | null;
  stockTaken: boolean;
  /** Pieces in stock now; null when the shop doesn't count this product. */
  stockNow: number | null;
  pickupDate: string | null;
  graceDays: number | null;
  refundDown: boolean | null;
  refund: RefundInfo | null;
  history: { action: string; actorName: string | null; note: string | null; createdAt: string }[];
};

/** The signed-in shop owner, or staff whose role includes Orders. */
async function requireOrdersTenant() {
  const tenant = await requireTenant();
  if (tenant.staff && !tenant.staff.permissions.includes("orders")) throw new AccessDenied();
  return tenant;
}

export async function getOrdersAction(): Promise<{ success: true; data: { settings: ShopPaymentSettingsData; orders: TenantOrder[] } } | Fail> {
  try {
    const tenant = await requireOrdersTenant();
    await expireOrders();
    const [settings, rows, main, extras] = await Promise.all([
      readPaymentSettings(tenant.id),
      prisma.shopOrder.findMany({ where: { tenantId: tenant.id }, orderBy: { createdAt: "desc" }, take: 200 }),
      prisma.tenant.findUnique({ where: { id: tenant.id }, select: { shopName: true, products: true } }),
      prisma.unitShop.findMany({ where: { tenantId: tenant.id }, select: { id: true, shopName: true, products: true } }),
    ]);
    const logs = await prisma.shopOrderLog.findMany({ where: { orderId: { in: rows.map((r) => r.id) } }, orderBy: { createdAt: "desc" } });
    const shops = new Map<string, { name: string; products: Record<string, any>[] }>([
      [tenant.id, { name: main?.shopName ?? tenant.shopName ?? "Shop", products: Array.isArray(main?.products) ? (main!.products as Record<string, any>[]) : [] }],
      ...extras.map((u): [string, { name: string; products: Record<string, any>[] }] => [u.id, { name: u.shopName || "Shop", products: Array.isArray(u.products) ? (u.products as Record<string, any>[]) : [] }]),
    ]);
    const orders = rows.map((r): TenantOrder => {
      const shop = shops.get(r.shopId ?? r.tenantId);
      const product = shop?.products.find((p) => p?.id === r.productId);
      return {
        id: r.id,
        orderNumber: r.orderNumber,
        shopName: shop?.name ?? "Shop",
        productName: r.productName,
        quantity: r.quantity,
        paymentType: r.paymentType as PaymentType,
        total: r.total,
        amountDue: r.amountDue,
        status: r.status as OrderStatus,
        customerName: r.customerName,
        referenceNo: r.referenceNo,
        rejectReason: r.rejectReason,
        hasProof: !!r.proofUrl,
        proofAt: r.proofAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
        decidedAt: r.decidedAt?.toISOString() ?? null,
        stockTaken: r.stockTaken,
        stockNow: product ? stockCount(product) : null,
        pickupDate: r.pickupDate,
        graceDays: r.graceDays,
        refundDown: r.refundDown,
        refund: refundOf(r),
        history: logs
          .filter((l) => l.orderId === r.id)
          .slice(0, 8)
          .map((l) => ({ action: l.action, actorName: l.actorName, note: l.note, createdAt: l.createdAt.toISOString() })),
      };
    });
    return { success: true, data: { settings, orders } };
  } catch (e) {
    return failed(e, "Couldn't load your orders.");
  }
}

/** A short-lived link to the receipt the shopper sent. */
export async function getOrderReceiptAction(orderId: string): Promise<{ success: true; url: string } | Fail> {
  try {
    const tenant = await requireOrdersTenant();
    const order = await prisma.shopOrder.findFirst({ where: { id: String(orderId), tenantId: tenant.id }, select: { proofUrl: true, proofKey: true } });
    if (!order?.proofUrl) throw new OrderError("No receipt was sent for this order.");
    return { success: true, url: await privateFileUrl(order.proofUrl, order.proofKey) };
  } catch (e) {
    return failed(e, "Couldn't open the receipt.");
  }
}

/** Save the shop's GCash details and switches. */
export async function saveShopPaymentSettingsAction(form: Partial<ShopPaymentSettingsData>): Promise<{ success: true; data: ShopPaymentSettingsData } | Fail> {
  try {
    const tenant = await requireOrdersTenant();
    const checked = checkPaymentSettings(form, cloudName());
    if (typeof checked === "string") return fail(checked);
    const before = await readPaymentSettings(tenant.id);
    await prisma.shopPaymentSettings.upsert({
      where: { tenantId: tenant.id },
      update: checked,
      create: { tenantId: tenant.id, ...checked },
    });
    const changes = auditChanges([
      ["GCash name", before.gcashName, checked.gcashName],
      ["GCash number", before.gcashNumber, checked.gcashNumber],
      ["QR picture", before.qrUrl ? "Set" : "None", !checked.qrUrl ? "None" : checked.qrUrl === before.qrUrl ? "Set" : "Changed"],
    ]);
    await logSpace({ section: "STORE_ORDERS", action: "CHANGED", summary: "Saved the shop's payment settings", changes });
    revalidatePath("/tenantdashboard/orders");
    return { success: true, data: checked };
  } catch (e) {
    return failed(e, "Couldn't save your payment settings.");
  }
}

async function actorOf() {
  const account = await requireAccount();
  const user = await prisma.user.findUnique({ where: { id: account.id }, select: { name: true } });
  return { id: account.id, name: user?.name ?? null };
}

async function ownOrder(tenantId: string, orderId: string) {
  const order = await prisma.shopOrder.findFirst({ where: { id: String(orderId), tenantId } });
  if (!order) throw new OrderError("This order no longer exists.");
  return order;
}

/** The space's activity log: who handled which order. */
function logOrderWork(order: OrderRow, action: AuditAction, what: string, changes: AuditChange[] = [], reason?: string) {
  return logSpace({
    section: "STORE_ORDERS",
    action,
    summary: `${what} order ${order.orderNumber}, ${order.quantity} x ${order.productName}`,
    changes,
    reason,
    shop: { tenantId: order.tenantId, shopId: order.shopId },
  });
}
const stockChange = (s: { before: number; after: number } | null): AuditChange[] =>
  s ? [{ field: "Stock", before: String(s.before), after: String(s.after) }] : [];

/** What to tell the shopper after a decision, in the chat and as a notice. */
async function tellAfter(order: OrderRow, owner: string, text: string, title: string) {
  await postShopMessage(order.conversationId, owner, text);
  await tellShopper(order.customerId, title, text);
}

/** The shop accepts the receipt. The pieces come off the stock. */
export async function approveOrderAction(orderId: string): Promise<{ success: true; stock: { before: number; after: number } | null } | Fail> {
  try {
    const tenant = await requireOrdersTenant();
    const actor = await actorOf();
    const order = await ownOrder(tenant.id, orderId);
    const result = await prisma.$transaction(async (tx) => {
      const fresh = await tx.shopOrder.findFirst({ where: { id: order.id, tenantId: tenant.id } });
      if (!fresh || fresh.status !== "CHECKING") throw new OrderError("This receipt was already decided.");
      const stock = fresh.stockTaken ? null : await adjustStock(tx, { tenantId: tenant.id, shopId: fresh.shopId }, fresh.productId, -fresh.quantity);
      const next: OrderStatus = fresh.paymentType === "FULL" ? "PAID" : "RESERVED";
      const claimed = await tx.shopOrder.updateMany({
        where: { id: fresh.id, status: "CHECKING" },
        data: {
          status: next,
          stockTaken: fresh.stockTaken || stock !== null,
          decidedAt: systemNow(),
          rejectReason: null,
          // Checked late: the pickup date can't already be past on the day it is accepted.
          ...(fresh.pickupDate && fresh.pickupDate < todayPH() && { pickupDate: todayPH() }),
        },
      });
      if (!claimed.count) throw new OrderError("This receipt was already decided.");
      await logOrder(tx, fresh.id, "APPROVED", actor, stock ? `Stock ${stock.before} to ${stock.after}` : null);
      return { stock, order: { ...fresh, status: next } };
    });
    const day = order.pickupDate && order.pickupDate < todayPH() ? todayPH() : order.pickupDate;
    after(() => tellAfter(order, tenant.userId, `${orderMessages.approved(order)}${day ? ` Pickup date: ${showDay(day)}.` : ""}`, "Your order was accepted"));
    await logOrderWork(order, "APPROVED", "Accepted the payment receipt of", stockChange(result.stock));
    revalidatePath("/tenantdashboard/orders");
    revalidatePath("/tenantdashboard/digital-storefront");
    return { success: true, stock: result.stock };
  } catch (e) {
    return failed(e, "Couldn't approve the receipt.");
  }
}

/** The shop refuses the receipt, with a reason. The shopper may send a new one. */
export async function rejectOrderAction(orderId: string, why: string): Promise<{ success: true } | Fail> {
  try {
    const tenant = await requireOrdersTenant();
    const actor = await actorOf();
    const reason = String(why ?? "").trim().slice(0, 300);
    if (reason.length < 3) return fail("Write why, so the shopper knows what to fix.");
    const order = await ownOrder(tenant.id, orderId);
    await prisma.$transaction(async (tx) => {
      const done = await tx.shopOrder.updateMany({
        where: { id: order.id, tenantId: tenant.id, status: "CHECKING" },
        data: { status: "REJECTED", rejectReason: reason, decidedAt: systemNow() },
      });
      if (!done.count) throw new OrderError("This receipt was already decided.");
      await logOrder(tx, order.id, "REJECTED", actor, reason);
    });
    after(() => tellAfter(order, tenant.userId, orderMessages.rejected(order, reason.endsWith(".") ? reason : `${reason}.`), "Your receipt was not accepted"));
    await logOrderWork(order, "REJECTED", "Rejected the payment receipt of", [], reason);
    revalidatePath("/tenantdashboard/orders");
    return { success: true };
  } catch (e) {
    return failed(e, "Couldn't reject the receipt.");
  }
}

/** A down payment's balance was paid, at pickup or by GCash. */
export async function balanceReceivedAction(orderId: string): Promise<{ success: true } | Fail> {
  try {
    const tenant = await requireOrdersTenant();
    const actor = await actorOf();
    const order = await ownOrder(tenant.id, orderId);
    await prisma.$transaction(async (tx) => {
      const done = await tx.shopOrder.updateMany({
        where: { id: order.id, tenantId: tenant.id, status: "RESERVED", paymentType: "DOWN" },
        data: { status: "PAID", decidedAt: systemNow() },
      });
      if (!done.count) throw new OrderError("This order isn't waiting for a balance.");
      await logOrder(tx, order.id, "BALANCE_RECEIVED", actor);
    });
    after(() => tellAfter(order, tenant.userId, orderMessages.balance(order), "Your order is paid"));
    await logOrderWork(order, "RECORDED", "Received the balance of");
    revalidatePath("/tenantdashboard/orders");
    return { success: true };
  } catch (e) {
    return failed(e, "Couldn't save the balance.");
  }
}

/** The shopper came to the shop and paid in full there, so no receipt was sent. The pieces come off the stock. */
export async function paidAtShopAction(orderId: string): Promise<{ success: true; stock: { before: number; after: number } | null } | Fail> {
  try {
    const tenant = await requireOrdersTenant();
    const actor = await actorOf();
    const order = await ownOrder(tenant.id, orderId);
    const stock = await prisma.$transaction(async (tx) => {
      const fresh = await tx.shopOrder.findFirst({ where: { id: order.id, tenantId: tenant.id } });
      if (!fresh || !["AWAITING_PAYMENT", "REJECTED"].includes(fresh.status)) throw new OrderError("This order isn't waiting for payment anymore.");
      const taken = fresh.stockTaken ? null : await adjustStock(tx, { tenantId: tenant.id, shopId: fresh.shopId }, fresh.productId, -fresh.quantity);
      const claimed = await tx.shopOrder.updateMany({
        where: { id: fresh.id, status: fresh.status },
        data: { status: "PAID", paymentType: "FULL", amountDue: fresh.total, stockTaken: fresh.stockTaken || taken !== null, decidedAt: systemNow(), rejectReason: null },
      });
      if (!claimed.count) throw new OrderError("This order just changed. Reload and try again.");
      await logOrder(tx, fresh.id, "PAID_AT_SHOP", actor, taken ? `Stock ${taken.before} to ${taken.after}` : null);
      return taken;
    });
    after(() => tellAfter(order, tenant.userId, orderMessages.paidAtShop(order), "Your order is paid"));
    await logOrderWork(order, "RECORDED", "Received full payment at the shop for", [{ field: "Amount", before: "-", after: peso(order.total) }, ...stockChange(stock)]);
    revalidatePath("/tenantdashboard/orders");
    revalidatePath("/tenantdashboard/digital-storefront");
    return { success: true, stock };
  } catch (e) {
    return failed(e, "Couldn't save the payment.");
  }
}

/** A reserved order: the balance was paid and the shopper took the item, in one step. */
export async function pickedUpAction(orderId: string): Promise<{ success: true } | Fail> {
  try {
    const tenant = await requireOrdersTenant();
    const actor = await actorOf();
    const order = await ownOrder(tenant.id, orderId);
    await prisma.$transaction(async (tx) => {
      const done = await tx.shopOrder.updateMany({
        where: { id: order.id, tenantId: tenant.id, status: "RESERVED", paymentType: "DOWN" },
        data: { status: "COMPLETED", decidedAt: systemNow() },
      });
      if (!done.count) throw new OrderError("This order isn't waiting for a balance.");
      await logOrder(tx, order.id, "BALANCE_RECEIVED", actor);
      await logOrder(tx, order.id, "COMPLETED", actor);
    });
    after(() => tellAfter(order, tenant.userId, orderMessages.completed(order), "Your order is complete"));
    await logOrderWork(order, "RECORDED", "Received the balance and released");
    revalidatePath("/tenantdashboard/orders");
    return { success: true };
  } catch (e) {
    return failed(e, "Couldn't mark the order done.");
  }
}

/** The shopper picked the order up. */
export async function completeOrderAction(orderId: string): Promise<{ success: true } | Fail> {
  try {
    const tenant = await requireOrdersTenant();
    const actor = await actorOf();
    const order = await ownOrder(tenant.id, orderId);
    await prisma.$transaction(async (tx) => {
      const done = await tx.shopOrder.updateMany({
        where: { id: order.id, tenantId: tenant.id, status: "PAID" },
        data: { status: "COMPLETED", decidedAt: systemNow() },
      });
      if (!done.count) throw new OrderError("Receive the balance first, then mark it done.");
      await logOrder(tx, order.id, "COMPLETED", actor);
    });
    after(() => tellAfter(order, tenant.userId, orderMessages.completed(order), "Your order is complete"));
    await logOrderWork(order, "CHANGED", "Marked as picked up");
    revalidatePath("/tenantdashboard/orders");
    return { success: true };
  } catch (e) {
    return failed(e, "Couldn't mark the order done.");
  }
}

/**
 * The shop cancels an order. Pieces already taken off the stock go back, and
 * money already received is marked to be returned.
 */
export async function cancelOrderAction(
  orderId: string,
  why: string,
  opts: { notPickedUp?: boolean; receiptArrived?: boolean } = {},
): Promise<{ success: true; refund: number } | Fail> {
  try {
    const tenant = await requireOrdersTenant();
    const actor = await actorOf();
    const reason = String(why ?? "").trim().slice(0, 300);
    if (reason.length < 3) return fail("Write why you are cancelling it.");
    const notPickedUp = opts?.notPickedUp === true;
    const order = await ownOrder(tenant.id, orderId);
    const money = await prisma.$transaction(async (tx) => {
      const fresh = await tx.shopOrder.findFirst({ where: { id: order.id, tenantId: tenant.id } });
      if (!fresh || !["AWAITING_PAYMENT", "CHECKING", "REJECTED", "RESERVED", "PAID"].includes(fresh.status)) {
        throw new OrderError("This order can't be cancelled now.");
      }
      if (notPickedUp && !isNotPickedUp(fresh)) throw new OrderError("The pickup time for this order isn't over yet.");
      const rules = { notPickedUp, receiptArrived: opts?.receiptArrived === true };
      const refund = refundFor(fresh, rules);
      const kept = Math.round((moneyReceived(fresh, rules.receiptArrived) - refund) * 100) / 100;
      const done = await tx.shopOrder.updateMany({
        where: { id: fresh.id, status: fresh.status },
        data: {
          status: "CANCELLED",
          rejectReason: reason,
          decidedAt: systemNow(),
          stockTaken: false,
          refundStatus: refund > 0 ? "DUE" : null,
          refundAmount: refund > 0 ? refund : null,
        },
      });
      if (!done.count) throw new OrderError("This order just changed. Reload and try again.");
      if (fresh.stockTaken) await adjustStock(tx, { tenantId: tenant.id, shopId: fresh.shopId }, fresh.productId, fresh.quantity).catch(() => null);
      await logOrder(tx, fresh.id, "CANCELLED", actor, notPickedUp ? `Not picked up. ${reason}` : reason);
      if (refund > 0) await logOrder(tx, fresh.id, "REFUND_DUE", actor, peso(refund));
      if (kept > 0) await logOrder(tx, fresh.id, "DOWN_KEPT", actor, peso(kept));
      return { refund, kept };
    });
    after(async () => {
      await tellAfter(order, tenant.userId, orderMessages.cancelled(order, reason.endsWith(".") ? reason : `${reason}.`), "Your order was cancelled");
      if (money.refund > 0) await tellAfter(order, tenant.userId, orderMessages.refundDue(order, money.refund), "A refund is due to you");
      if (money.kept > 0) await tellAfter(order, tenant.userId, orderMessages.downKept(order), "Your down payment was kept");
    });
    await logOrderWork(order, "CANCELLED", "Cancelled", money.refund > 0 ? [{ field: "Refund due", before: "-", after: peso(money.refund) }] : [], reason);
    revalidatePath("/tenantdashboard/orders");
    revalidatePath("/tenantdashboard/digital-storefront");
    return { success: true, refund: money.refund };
  } catch (e) {
    return failed(e, "Couldn't cancel the order.");
  }
}

/** The shop returned the money from its own GCash and records the reference. */
export async function refundSentAction(orderId: string, reference: string): Promise<{ success: true } | Fail> {
  try {
    const tenant = await requireOrdersTenant();
    const actor = await actorOf();
    const ref = String(reference ?? "").trim().slice(0, 60);
    if (ref.length < 4) return fail("Enter the GCash reference number of the refund.");
    const order = await ownOrder(tenant.id, orderId);
    await prisma.$transaction(async (tx) => {
      const done = await tx.shopOrder.updateMany({
        where: { id: order.id, tenantId: tenant.id, refundStatus: "DUE" },
        data: { refundStatus: "SENT", refundRef: ref, refundSentAt: systemNow() },
      });
      if (!done.count) throw new OrderError("No refund is waiting for this order.");
      await logOrder(tx, order.id, "REFUND_SENT", actor, `Reference ${ref}`);
    });
    after(() => tellAfter(order, tenant.userId, orderMessages.refundSent(order, order.refundAmount ?? 0, ref), "Your refund was sent"));
    await logOrderWork(order, "SENT", "Recorded the refund of", [{ field: "GCash reference", before: "-", after: ref }]);
    revalidatePath("/tenantdashboard/orders");
    return { success: true };
  } catch (e) {
    return failed(e, "Couldn't save the refund.");
  }
}
