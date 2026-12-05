"use client";

/**
 * Orders: what shoppers reserved or bought from the shop. The shop checks each
 * receipt (like the mall office checks a rent payment), and approving takes the
 * pieces off the stock. Payment settings hold the GCash details and switches.
 */
import { useState } from "react";
import { Banner, Button, Checkbox, Input, InputArea, Loader, cn } from "@cloudflare/kumo";
import { toast } from "sonner";
import { AdminDialog, AdminPage, EmptyNote, PageTabs, Panel } from "@/components/admin/page-kit";
import { confirmAction } from "@/components/confirm-dialog";
import { ProofImage } from "@/components/admin/proof-viewer";
import { OrderSettings } from "@/components/tenant/order-settings";
import {
  approveOrderAction,
  balanceReceivedAction,
  cancelOrderAction,
  completeOrderAction,
  paidAtShopAction,
  pickedUpAction,
  refundSentAction,
  getOrderReceiptAction,
  getOrdersAction,
  rejectOrderAction,
  type TenantOrder,
} from "@/app/actions/shop-orders";
import { ORDER_REJECT_REASONS, ORDER_STATUS_LABEL, isNotPickedUp, lastPickupDay, peso, refundFor, showDay, showGcashNumber, type OrderStatus } from "@/lib/shop-orders";
import { formatPHDateTime } from "@/lib/ph-date";
import { useServerData } from "@/lib/use-server-page";

type Tab = "check" | "reserved" | "waiting" | "refunds" | "history" | "settings";

const TAB_STATUSES: Record<Exclude<Tab, "settings" | "refunds">, OrderStatus[]> = {
  check: ["CHECKING"],
  reserved: ["RESERVED", "PAID"],
  waiting: ["AWAITING_PAYMENT", "REJECTED"],
  history: ["COMPLETED", "CANCELLED", "EXPIRED"],
};

const STATUS_TONE: Record<OrderStatus, string> = {
  AWAITING_PAYMENT: "text-kumo-subtle",
  CHECKING: "text-kumo-warning",
  RESERVED: "text-kumo-success",
  PAID: "text-kumo-success",
  COMPLETED: "text-kumo-subtle",
  REJECTED: "text-kumo-danger",
  CANCELLED: "text-kumo-subtle",
  EXPIRED: "text-kumo-subtle",
};

const ACTION_WORDS: Record<string, string> = {
  CREATED: "Order made",
  PROOF_SENT: "Receipt sent",
  APPROVED: "Receipt approved",
  REJECTED: "Receipt rejected",
  PAID_AT_SHOP: "Paid at the shop",
  BALANCE_RECEIVED: "Balance received",
  REFUND_DUE: "Refund due",
  REFUND_NUMBER: "Refund number given",
  REFUND_SENT: "Refund sent",
  DOWN_KEPT: "Down payment kept",
  COMPLETED: "Marked done",
  CANCELLED: "Cancelled",
  EXPIRED: "Expired",
};

export default function OrdersPage() {
  const { data, error, loading, reload } = useServerData(null, getOrdersAction, null, { live: true });
  const [tab, setTab] = useState<Tab>("check");
  const [busy, setBusy] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ order: TenantOrder; url: string | null; error: string | null } | null>(null);
  const [refusal, setRefusal] = useState<{ order: TenantOrder; kind: "reject" | "cancel" } | null>(null);
  const [reason, setReason] = useState("");
  /** Cancelling because the item wasn't picked up. */
  const [missed, setMissed] = useState(false);
  const [arrived, setArrived] = useState(false);
  const [refunding, setRefunding] = useState<TenantOrder | null>(null);
  const [refundRef, setRefundRef] = useState("");

  const orders = data?.orders ?? [];
  const inTab = (t: Exclude<Tab, "settings">) => orders.filter((o) => (t === "refunds" ? o.refund?.status === "DUE" : TAB_STATUSES[t].includes(o.status)));
  const shown = tab === "settings" ? [] : inTab(tab);
  const manyShops = new Set(orders.map((o) => o.shopName)).size > 1;

  /** Runs one change, then reads the list again. */
  const act = async (order: TenantOrder, work: () => Promise<{ success: true } | { success: false; error: string }>, done: string) => {
    setBusy(order.id);
    try {
      const res = await work();
      if (res.success) toast.success(done);
      else toast.error(res.error);
    } catch {
      toast.error("Couldn't save. Check your connection and try again.");
    } finally {
      setBusy(null);
      void reload();
    }
  };

  const approve = async (order: TenantOrder) => {
    if (order.stockNow !== null && order.stockNow < order.quantity && !order.stockTaken) {
      toast.error(`Only ${order.stockNow} left. Reject this receipt, or correct your stock first.`);
      return;
    }
    const stockLine =
      order.stockTaken || order.stockNow === null
        ? "Your stock is not counted for this product, so it won't change."
        : `Your stock goes from ${order.stockNow} to ${order.stockNow - order.quantity}.`;
    const ok = await confirmAction({
      title: "Approve this receipt?",
      description: `${order.quantity} x ${order.productName}, ${peso(order.amountDue)}. ${stockLine}`,
      confirmLabel: "Approve",
      destructive: false,
    });
    if (ok) await act(order, () => approveOrderAction(order.id), "Receipt approved. The shopper was told.");
  };

  const viewReceipt = async (order: TenantOrder) => {
    setReceipt({ order, url: null, error: null });
    const res = await getOrderReceiptAction(order.id).catch(() => null);
    setReceipt({ order, url: res?.success ? res.url : null, error: res?.success ? null : (res?.error ?? "Couldn't open the receipt.") });
  };

  const submitRefusal = async () => {
    if (!refusal) return;
    const { order, kind } = refusal;
    setRefusal(null);
    await act(
      order,
      () => (kind === "reject" ? rejectOrderAction(order.id, reason) : cancelOrderAction(order.id, reason, { notPickedUp: missed, receiptArrived: arrived })),
      kind === "reject" ? "Receipt rejected. The shopper was told." : "Order cancelled.",
    );
    setReason("");
  };

  const openCancel = (order: TenantOrder, notPickedUp: boolean) => {
    setMissed(notPickedUp);
    setArrived(false);
    setReason(notPickedUp ? "The item was not picked up in time." : "");
    setRefusal({ order, kind: "cancel" });
  };

  const submitRefund = async () => {
    const order = refunding;
    if (!order) return;
    setRefunding(null);
    await act(order, () => refundSentAction(order.id, refundRef), "Refund saved. The shopper was told.");
    setRefundRef("");
  };

  /** What cancelling would return, worked out the same way as on the server. */
  const returning = refusal?.kind === "cancel" ? refundFor(refusal.order, { notPickedUp: missed, receiptArrived: arrived }) : 0;

  const tabs = [
    { value: "check", label: `To check (${inTab("check").length})` },
    { value: "reserved", label: `Reserved (${inTab("reserved").length})` },
    { value: "waiting", label: `Waiting for payment (${inTab("waiting").length})` },
    { value: "refunds", label: `Refunds (${inTab("refunds").length})` },
    { value: "history", label: "History" },
    { value: "settings", label: "Payment settings" },
  ];

  const empty: Record<Exclude<Tab, "settings">, [string, string]> = {
    check: ["No receipts to check", "When a shopper sends a receipt, it shows here."],
    reserved: ["Nothing reserved", "Orders you approved show here until they are picked up."],
    waiting: ["No one is waiting to pay", "Orders where the shopper has not sent a receipt yet show here."],
    refunds: ["No refunds to send", "Cancelled orders that still owe the shopper money show here."],
    history: ["No finished orders yet", "Done, cancelled and expired orders show here."],
  };

  return (
    <AdminPage title="Orders" description="Reservations and payments from shoppers. Check each receipt, then approve it.">
      <PageTabs value={tab} onValueChange={(v) => setTab(v as Tab)} tabs={tabs} />

      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-kumo-danger">{error}</p>
          <Button size="sm" variant="secondary" onClick={reload}>
            Try again
          </Button>
        </div>
      )}

      {!data ? (
        loading && (
          <div className="flex justify-center py-20">
            <Loader />
          </div>
        )
      ) : tab === "settings" ? (
        <OrderSettings key={JSON.stringify(data.settings)} saved={data.settings} onSaved={reload} />
      ) : (
        <>
          {!data.settings.acceptReservations && (
            <Banner
              description={
                <>
                  Reservations are off, so shoppers can't order yet.{" "}
                  <button type="button" onClick={() => setTab("settings")} className="font-medium underline">
                    Open Payment settings
                  </button>
                </>
              }
            />
          )}
          <Panel flush>
            {shown.length === 0 ? (
              <EmptyNote title={empty[tab][0]}>{empty[tab][1]}</EmptyNote>
            ) : (
              <ul className="divide-y divide-kumo-line">
                {shown.map((order) => (
                  <li key={order.id} className="space-y-3 p-4 sm:px-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-kumo-default wrap-anywhere">{order.customerName || "A shopper"}</p>
                        <p className="text-sm text-kumo-subtle">
                          {order.orderNumber}, {order.quantity} x {order.productName}
                          {manyShops ? `, ${order.shopName}` : ""}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-sm font-semibold tabular-nums text-kumo-default">{peso(order.amountDue)}</p>
                        <p className={cn("text-sm font-medium", STATUS_TONE[order.status])}>{ORDER_STATUS_LABEL[order.status]}</p>
                      </div>
                    </div>

                    <p className="text-sm text-kumo-default">
                      {order.paymentType === "DOWN" ? `Down payment ${peso(order.amountDue)} of ${peso(order.total)}` : `Full payment ${peso(order.total)}`}
                      {order.referenceNo ? `. Reference ${order.referenceNo}` : ""}
                      {order.proofAt ? `. Receipt sent ${formatPHDateTime(order.proofAt)}` : ""}
                    </p>
                    {order.pickupDate && (order.status === "RESERVED" || order.status === "PAID" || order.status === "CHECKING") && (
                      <p className={cn("text-sm", isNotPickedUp(order) ? "font-medium text-kumo-danger" : "text-kumo-default")}>
                        Pickup on {showDay(order.pickupDate)}
                        {isNotPickedUp(order) ? `. Not picked up. You held it until ${showDay(lastPickupDay(order.pickupDate, order.graceDays))}.` : ""}
                      </p>
                    )}
                    {order.refund && (
                      <p className="text-sm text-kumo-default">
                        {order.refund.status === "DUE"
                          ? `Refund ${peso(order.refund.amount)} to send. ${order.refund.number ? `GCash ${showGcashNumber(order.refund.number)}` : "The shopper has not given a GCash number yet."}`
                          : `Refund ${peso(order.refund.amount)} sent. Reference ${order.refund.reference}`}
                      </p>
                    )}
                    {order.status === "RESERVED" && <p className="text-sm text-kumo-subtle">Balance to receive: {peso(order.total - order.amountDue)}</p>}
                    {order.status === "REJECTED" && order.rejectReason && <p className="text-sm text-kumo-danger">Rejected: {order.rejectReason}</p>}
                    {order.status === "CANCELLED" && order.rejectReason && <p className="text-sm text-kumo-subtle">Cancelled: {order.rejectReason}</p>}
                    {order.status === "CHECKING" && (
                      <p className={cn("text-sm", order.stockNow !== null && order.stockNow < order.quantity ? "font-medium text-kumo-danger" : "text-kumo-subtle")}>
                        {order.stockNow === null
                          ? "Stock is not counted for this product."
                          : order.stockNow < order.quantity
                            ? `Only ${order.stockNow} left, so you can't approve this. Reject it, or correct your stock first.`
                            : `Stock now ${order.stockNow}. After approving: ${order.stockNow - order.quantity}.`}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {order.hasProof && (
                        <Button size="sm" variant="secondary" className="mr-auto" onClick={() => viewReceipt(order)}>
                          View receipt
                        </Button>
                      )}
                      {order.status === "CHECKING" && (
                        <>
                          <Button size="sm" variant="secondary-destructive" disabled={busy === order.id} onClick={() => (setReason(""), setRefusal({ order, kind: "reject" }))}>
                            Reject
                          </Button>
                          <Button size="sm" variant="primary" loading={busy === order.id} disabled={busy === order.id} onClick={() => approve(order)}>
                            Approve
                          </Button>
                        </>
                      )}
                      {["AWAITING_PAYMENT", "REJECTED"].includes(order.status) && (
                        <Button size="sm" variant="primary" loading={busy === order.id} disabled={busy === order.id} onClick={() => act(order, () => paidAtShopAction(order.id), "Payment saved. The pieces came off your stock.")}>
                          Paid at the shop
                        </Button>
                      )}
                      {order.status === "RESERVED" && order.paymentType === "DOWN" && (
                        <>
                          <Button size="sm" variant="secondary" loading={busy === order.id} disabled={busy === order.id} onClick={() => act(order, () => balanceReceivedAction(order.id), "Balance saved.")}>
                            Balance received
                          </Button>
                          <Button size="sm" variant="primary" loading={busy === order.id} disabled={busy === order.id} onClick={() => act(order, () => pickedUpAction(order.id), "Paid and picked up.")}>
                            Paid and picked up
                          </Button>
                        </>
                      )}
                      {order.status === "PAID" && (
                        <Button size="sm" variant="primary" loading={busy === order.id} disabled={busy === order.id} onClick={() => act(order, () => completeOrderAction(order.id), "Order marked done.")}>
                          Mark done (picked up)
                        </Button>
                      )}
                      {["AWAITING_PAYMENT", "CHECKING", "REJECTED", "RESERVED", "PAID"].includes(order.status) && (
                        <Button size="sm" variant="ghost" disabled={busy === order.id} onClick={() => openCancel(order, false)}>
                          Cancel order
                        </Button>
                      )}
                      {isNotPickedUp(order) && (
                        <Button size="sm" variant="secondary-destructive" disabled={busy === order.id} onClick={() => openCancel(order, true)}>
                          Cancel: not picked up
                        </Button>
                      )}
                      {order.refund?.status === "DUE" && (
                        <Button size="sm" variant="primary" disabled={busy === order.id} onClick={() => (setRefundRef(""), setRefunding(order))}>
                          Refund sent
                        </Button>
                      )}
                    </div>

                    {order.history.length > 0 && (
                      <details className="text-sm">
                        <summary className="cursor-pointer text-kumo-subtle hover:text-kumo-default">History</summary>
                        <ul className="mt-2 space-y-1 text-kumo-subtle">
                          {order.history.map((h, i) => (
                            <li key={i}>
                              {formatPHDateTime(h.createdAt)}, {ACTION_WORDS[h.action] ?? h.action}
                              {h.actorName ? ` by ${h.actorName}` : ""}
                              {h.note ? `: ${h.note}` : ""}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </>
      )}

      <AdminDialog
        open={receipt !== null}
        onClose={() => setReceipt(null)}
        size="lg"
        title="Receipt"
        description={receipt ? `${receipt.order.orderNumber}, ${peso(receipt.order.amountDue)}` : undefined}
      >
        {receipt?.error ? (
          <Banner variant="error" description={receipt.error} />
        ) : receipt?.url ? (
          <ProofImage url={receipt.url} />
        ) : (
          <div className="flex justify-center py-10">
            <Loader />
          </div>
        )}
      </AdminDialog>

      <AdminDialog
        open={refusal !== null}
        onClose={() => setRefusal(null)}
        title={refusal?.kind === "reject" ? "Reject this receipt" : "Cancel this order"}
        description={refusal ? `${refusal.order.orderNumber}, ${refusal.order.productName}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRefusal(null)}>
              Back
            </Button>
            <Button variant="destructive" disabled={reason.trim().length < 3} onClick={submitRefusal}>
              {refusal?.kind === "reject" ? "Reject receipt" : "Cancel order"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-kumo-subtle">
            {refusal?.kind === "reject"
              ? "The shopper sees this reason and can send a new receipt."
              : "The shopper is told why. Pieces already taken off your stock are put back."}
          </p>
          {refusal?.kind === "reject" && (
            <div className="flex flex-wrap gap-2">
              {ORDER_REJECT_REASONS.map((r) => (
                <Button key={r} size="sm" variant="secondary" onClick={() => setReason(r)}>
                  {r}
                </Button>
              ))}
            </div>
          )}
          {refusal?.kind === "cancel" && refusal.order.status === "CHECKING" && (
            <Checkbox label="The money arrived in my GCash" checked={arrived} onCheckedChange={(v) => setArrived(v === true)} />
          )}
          {refusal?.kind === "cancel" && (
            <p className="text-sm font-medium text-kumo-default">
              {returning > 0 ? `You will need to return ${peso(returning)} from your GCash.` : "No refund will be recorded."}
            </p>
          )}
          <InputArea label="Reason" value={reason} onValueChange={setReason} maxLength={300} rows={3} className="w-full" />
        </div>
      </AdminDialog>

      <AdminDialog
        open={refunding !== null}
        onClose={() => setRefunding(null)}
        title="Refund sent"
        description={refunding ? `${refunding.orderNumber}, ${peso(refunding.refund?.amount ?? 0)}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRefunding(null)}>
              Back
            </Button>
            <Button variant="primary" disabled={refundRef.trim().length < 4} onClick={submitRefund}>
              Save refund
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-kumo-subtle">
            Send the money in your GCash app first{refunding?.refund?.number ? ` to ${showGcashNumber(refunding.refund.number)}` : ""}, then enter the reference number here.
          </p>
          <Input label="GCash reference number" value={refundRef} maxLength={60} onChange={(e) => setRefundRef(e.target.value)} className="w-full" />
        </div>
      </AdminDialog>
    </AdminPage>
  );
}
