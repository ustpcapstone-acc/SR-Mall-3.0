"use server";

/** A shopper's own receipts (/account/receipts). Only their own orders are ever read. */
import { prisma } from "@srmall/database";
import { requireAccount } from "@/lib/action-guard";
import { AccessDenied } from "@/lib/auth-server";
import { receiptOf, type OrderReceipt } from "@/lib/order-receipt";
import { findShop } from "@/lib/shops";
import { privateFileUrl } from "@/lib/upload-server";

type Fail = { success: false; error: string };

function failed(e: unknown, fallback: string): Fail {
  if (e instanceof AccessDenied) return { success: false, error: e.message };
  console.error("[ORDER_RECEIPT]", e);
  return { success: false, error: fallback };
}

/** Every order the shop received money for, latest payment first. */
export async function listMyReceiptsAction(): Promise<{ success: true; data: OrderReceipt[] } | Fail> {
  try {
    // A restricted account keeps its receipts.
    const account = await requireAccount();
    const orders = await prisma.shopOrder.findMany({
      where: { customerId: account.id, status: { in: ["RESERVED", "PAID", "COMPLETED", "CANCELLED"] } },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    const [logs, names] = await Promise.all([
      prisma.shopOrderLog.findMany({ where: { orderId: { in: orders.map((o) => o.id) } }, select: { orderId: true, action: true, createdAt: true } }),
      Promise.all([...new Set(orders.map((o) => o.shopId ?? o.tenantId))].map(async (id) => [id, (await findShop(id))?.shopName] as const)),
    ]);
    const nameOf = new Map(names);
    const data = orders
      .map((o) => receiptOf(o, logs.filter((l) => l.orderId === o.id), nameOf.get(o.shopId ?? o.tenantId) || "The shop"))
      .filter((r): r is OrderReceipt => r !== null)
      .sort((a, b) => b.paidAt.localeCompare(a.paidAt));
    return { success: true, data };
  } catch (e) {
    return failed(e, "Couldn't load your receipts.");
  }
}

/** A short-lived link to the GCash screenshot the shopper sent for their own order. */
export async function getMyProofAction(orderId: string): Promise<{ success: true; url: string } | Fail> {
  try {
    const account = await requireAccount();
    const order = await prisma.shopOrder.findFirst({ where: { id: String(orderId), customerId: account.id }, select: { proofUrl: true, proofKey: true } });
    if (!order?.proofUrl) return { success: false, error: "No picture was sent for this order." };
    return { success: true, url: await privateFileUrl(order.proofUrl, order.proofKey) };
  } catch (e) {
    return failed(e, "Couldn't open the picture.");
  }
}
