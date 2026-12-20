"use client";

/** My Account: the shopper's reservations and purchases, and where each one stands. */
import { useState } from "react";
import Link from "next/link";
import { Button, Input } from "@cloudflare/kumo";
import { toast } from "sonner";
import { OrderDialog } from "@/components/chat/order-dialog";
import { listMyOrdersAction, saveRefundNumberAction, type ShopperOrder } from "@/app/actions/shop-orders";
import { listMyReceiptsAction } from "@/app/actions/order-receipts";
import { EmptyNote, Panel } from "@/components/admin/page-kit";
import { LoadError, Waiting } from "@/components/account/account-data";
import { ReceiptDialog } from "@/components/account/receipt-dialog";
import { MORE_LINK } from "@/components/account/rows";
import type { OrderReceipt } from "@/lib/order-receipt";
import { SHOPPER_STATUS_LABEL, isNotPickedUp, lastPickupDay, peso, showDay, showGcashNumber, type OrderStatus } from "@/lib/shop-orders";
import { useServerData } from "@/lib/use-server-page";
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

const GROUPS: { key: string; label: string; has: OrderStatus[] }[] = [
  { key: "pay", label: "To pay", has: ["AWAITING_PAYMENT", "REJECTED"] },
  { key: "checking", label: "Being checked", has: ["CHECKING"] },
  { key: "pickup", label: "To pick up", has: ["RESERVED", "PAID"] },
  { key: "done", label: "Done", has: ["COMPLETED"] },
  { key: "ended", label: "Cancelled", has: ["CANCELLED", "EXPIRED"] },
];
/** How many are added each time. */
const STEP = 20;

/** The Overview shows the newest `limit`; the Orders page shows all, by where they stand. */
export function MyOrders({ limit, onChanged }: { limit?: number; onChanged?: () => void }) {
  const { data: orders, error, reload } = useServerData(null, listMyOrdersAction, null, { live: true });
  const receipts = useServerData(null, listMyReceiptsAction, null, { live: true });
  const [group, setGroup] = useState("all");
  const [shown, setShown] = useState(STEP);
  const [open, setOpen] = useState<ShopperOrder | null>(null);
  const [receipt, setReceipt] = useState<OrderReceipt | null>(null);
  const changed = () => {
    reload();
    onChanged?.();
  };

  if (!orders) return error ? <LoadError error={error} onRetry={reload} /> : <Waiting />;

  const pick = GROUPS.find((g) => g.key === group);
  const matching = pick ? orders.filter((o) => pick.has.includes(o.status)) : orders;
  const list = matching.slice(0, limit ?? shown);
  const choices = [
    { key: "all", label: "All", n: orders.length },
    ...GROUPS.map((g) => ({ key: g.key, label: g.label, n: orders.filter((o) => g.has.includes(o.status)).length })),
  ];

  return (
    <>
      <Panel
        flush
        title={limit ? "Latest orders" : undefined}
        actions={
          limit ? (
            <Link href="/account/orders" className={MORE_LINK}>
              All orders
            </Link>
          ) : undefined
        }
      >
        {!limit && orders.length > 0 && (
          <div role="group" aria-label="Show orders" className="flex flex-wrap gap-2 border-b border-kumo-line p-4 sm:px-5">
            {choices.map((g) => (
              <Button
                key={g.key}
                size="sm"
                variant={group === g.key ? "primary" : "secondary"}
                aria-pressed={group === g.key}
                onClick={() => {
                  setGroup(g.key);
                  setShown(STEP);
                }}
              >
                {g.label} ({g.n})
              </Button>
            ))}
          </div>
        )}
        {list.length === 0 ? (
          <EmptyNote title={orders.length ? "No orders here" : "No orders yet"}>
            {orders.length ? "Choose another group above." : "Open a product and ask the shop to reserve or buy it. Your order appears here."}
          </EmptyNote>
        ) : (
          <ul className="divide-y divide-kumo-line">
            {list.map((o) => {
              const paid = receipts.data?.find((r) => r.orderId === o.id);
              return (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-kumo-default wrap-anywhere">
                      {o.quantity} x {o.productName}, {o.shopName}
                    </p>
                    <p className="text-sm text-kumo-subtle">
                      {o.orderNumber}, {formatPHDate(o.createdAt)}. {o.paymentType === "DOWN" ? "Down payment" : "Full payment"} {peso(o.amountDue)}
                      {o.paymentType === "DOWN" ? ` of ${peso(o.total)}` : ""}
                    </p>
                    <p className={`text-sm font-medium ${TONE[o.status] ?? "text-kumo-subtle"}`}>{SHOPPER_STATUS_LABEL[o.status]}</p>
                    {(o.status === "REJECTED" || o.status === "CANCELLED") && o.rejectReason && (
                      <p className="text-sm text-kumo-subtle wrap-anywhere">Reason: {o.rejectReason}</p>
                    )}
                    {o.pickupDate && (o.status === "CHECKING" || o.status === "RESERVED" || o.status === "PAID") && (
                      <p className="text-sm text-kumo-subtle">
                        Pickup on {showDay(o.pickupDate)}
                        {isNotPickedUp(o) ? ". The pickup time is over. Message the shop now." : `. Held until ${showDay(lastPickupDay(o.pickupDate, o.graceDays))}.`}
                      </p>
                    )}
                    {o.refund && <Refund order={o} onSaved={changed} />}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {paid && (
                      <Button size="sm" variant="secondary" onClick={() => setReceipt(paid)} aria-label={`View receipt ${o.orderNumber}`}>
                        Receipt
                      </Button>
                    )}
                    {(o.status === "AWAITING_PAYMENT" || o.status === "REJECTED") && (
                      <Button size="sm" variant="primary" onClick={() => setOpen(o)}>
                        {o.status === "REJECTED" ? "Send a new receipt" : "Pay now"}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {!limit && matching.length > shown && (
          <div className="flex justify-center border-t border-kumo-line p-4">
            <Button variant="secondary" onClick={() => setShown((n) => n + STEP)}>
              Show more
            </Button>
          </div>
        )}
      </Panel>
      {open && <OrderDialog shopId={open.shopId} productId={open.productId} onClose={() => setOpen(null)} onChanged={changed} />}
      {receipt && <ReceiptDialog receipt={receipt} onClose={() => setReceipt(null)} />}
    </>
  );
}
