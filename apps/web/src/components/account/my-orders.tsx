"use client";

/** My Account: the shopper's reservations and purchases, and where each one stands. */
import { useEffect, useState } from "react";
import { Button, Input } from "@cloudflare/kumo";
import { toast } from "sonner";
import { OrderDialog } from "@/components/chat/order-dialog";
import { listMyOrdersAction, saveRefundNumberAction, type ShopperOrder } from "@/app/actions/shop-orders";
import { SHOPPER_STATUS_LABEL, isNotPickedUp, lastPickupDay, peso, showDay, showGcashNumber } from "@/lib/shop-orders";
import { formatPHDate } from "@/lib/ph-date";

const TONE: Record<string, string> = {
  AWAITING_PAYMENT: "text-kumo-warning",
  REJECTED: "text-kumo-danger",
  RESERVED: "text-kumo-success",
  PAID: "text-kumo-success",
};

/** A refund owed to the shopper: where to send it, or that it was sent. */
function Refund({ order, onSaved }: { order: ShopperOrder; onSaved: () => void }) {
  const refund = order.refund!;
  const [number, setNumber] = useState(refund.number ? showGcashNumber(refund.number) : "");
  const [saving, setSaving] = useState(false);

  if (refund.status === "SENT") {
    return (
      <p className="text-sm text-kumo-default">
        Refund of {peso(refund.amount)} sent by the shop. Reference {refund.reference}
      </p>
    );
  }

  const save = async () => {
    setSaving(true);
    const res = await saveRefundNumberAction(order.id, number).catch(() => null);
    setSaving(false);
    if (!res?.success) return void toast.error(res?.error ?? "Couldn't save your number.");
    toast.success("Number saved. The shop was told.");
    onSaved();
  };

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-kumo-default">
        Refund of {peso(refund.amount)} due. {refund.number ? "The shop will send it to this number." : "Give your GCash number so the shop can send it."}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <Input label="Your GCash number" inputMode="tel" value={number} onChange={(e) => setNumber(e.target.value)} placeholder="0917 123 4567" />
        <Button size="sm" variant="primary" loading={saving} disabled={saving || !number.trim()} onClick={save}>
          Save number
        </Button>
      </div>
    </div>
  );
}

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
              {o.pickupDate && (o.status === "CHECKING" || o.status === "RESERVED" || o.status === "PAID") && (
                <p className="text-sm text-kumo-subtle">
                  Pickup on {showDay(o.pickupDate)}
                  {isNotPickedUp(o) ? ". The pickup time is over. Message the shop now." : `. Held until ${showDay(lastPickupDay(o.pickupDate, o.graceDays))}.`}
                </p>
              )}
              {o.refund && <Refund order={o} onSaved={() => setVersion((v) => v + 1)} />}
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
          onClose={() => setOpen(null)}
          onChanged={() => setVersion((v) => v + 1)}
        />
      )}
    </section>
  );
}
