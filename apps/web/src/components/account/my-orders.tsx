"use client";

/** My Account: the shopper's reservations and purchases, and where each one stands. */
import { useEffect, useState } from "react";
import { Button } from "@cloudflare/kumo";
import { OrderDialog } from "@/components/chat/order-dialog";
import { listMyOrdersAction, type ShopperOrder } from "@/app/actions/shop-orders";
import { SHOPPER_STATUS_LABEL, peso } from "@/lib/shop-orders";
import { formatPHDate } from "@/lib/ph-date";

const TONE: Record<string, string> = {
  AWAITING_PAYMENT: "text-kumo-warning",
  REJECTED: "text-kumo-danger",
  RESERVED: "text-kumo-success",
  PAID: "text-kumo-success",
};

export function MyOrders() {
  const [orders, setOrders] = useState<ShopperOrder[] | null>(null);
  const [open, setOpen] = useState<ShopperOrder | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let alive = true;
    listMyOrdersAction()
      .then((res) => alive && setOrders(res.success ? res.data : []))
      .catch(() => alive && setOrders([]));
    return () => {
      alive = false;
    };
  }, [version]);

  if (!orders || orders.length === 0) return null;

  return (
    <section aria-labelledby="my-orders" className="space-y-3 rounded-xl border border-kumo-line bg-kumo-base p-4 sm:p-5">
      <h2 id="my-orders" className="font-display text-lg font-semibold text-kumo-default">
        My orders
      </h2>
      <ul className="divide-y divide-kumo-line">
        {orders.slice(0, 8).map((o) => (
          <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-kumo-default wrap-anywhere">
                {o.quantity} x {o.productName}, {o.shopName}
              </p>
              <p className="text-sm text-kumo-subtle">
                {o.orderNumber}, {formatPHDate(o.createdAt)}. {o.paymentType === "DOWN" ? "Down payment" : "Full payment"} {peso(o.amountDue)}
              </p>
              <p className={`text-sm font-medium ${TONE[o.status] ?? "text-kumo-subtle"}`}>{SHOPPER_STATUS_LABEL[o.status]}</p>
            </div>
            {(o.status === "AWAITING_PAYMENT" || o.status === "REJECTED") && (
              <Button size="sm" variant="primary" onClick={() => setOpen(o)}>
                {o.status === "REJECTED" ? "Send a new receipt" : "Pay now"}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {open && (
        <OrderDialog
          shopId={open.shopId}
          productId={open.productId}
          startType={open.paymentType}
          onClose={() => setOpen(null)}
          onChanged={() => setVersion((v) => v + 1)}
        />
      )}
    </section>
  );
}
