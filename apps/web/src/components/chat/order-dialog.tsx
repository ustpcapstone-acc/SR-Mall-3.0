"use client";

/**
 * A shopper reserves or buys a product: choose how many and how to pay, pay the
 * shop's GCash, then send the receipt. The same steps as paying rent ahead; the
 * shop checks the receipt under Orders.
 */
import { useEffect, useState } from "react";
import { Banner, Button, Checkbox, Input, Loader, cn } from "@cloudflare/kumo";
import { Copy, Minus, Plus, UploadSimple } from "@phosphor-icons/react";
import { toast } from "sonner";
import { AdminDialog } from "@/components/admin/page-kit";
import {
  cancelMyOrderAction,
  createOrderAction,
  getOrderChoiceAction,
  submitOrderProofAction,
  type OrderChoice,
  type ShopperOrder,
} from "@/app/actions/shop-orders";
import { ORDER_PROOF_FOLDER, addDays, orderAmounts, orderTerms, peso, pickupRule, showDay, showGcashNumber, todayPH, type PaymentType } from "@/lib/shop-orders";

async function copy(value: string, what: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`${what} copied`);
  } catch {
    toast.error(`Couldn't copy. Type the ${what.toLowerCase()} instead.`);
  }
}

const TYPES: { type: PaymentType; title: (pay: string) => string; text: (rest: string, percent: number) => string }[] = [
  { type: "DOWN", title: (pay) => `Down payment ${pay}`, text: (rest, percent) => `${percent}% now to reserve it. Pay the remaining ${rest} when you pick it up.` },
  { type: "FULL", title: (pay) => `Full payment ${pay}`, text: () => "Pay everything now. Nothing is left to pay at pickup." },
];

export function OrderDialog({
  shopId,
  productId,
  conversationId,
  onClose,
  onChanged,
}: {
  shopId: string;
  productId: string;
  conversationId?: string | null;
  onClose: () => void;
  /** Something about the order changed, so the chat can look again. */
  onChanged?: () => void;
}) {
  const [choice, setChoice] = useState<OrderChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<ShopperOrder | null>(null);
  const [changing, setChanging] = useState(false);
  const [quantity, setQuantity] = useState(1);
  /** Chosen after the shopper has seen the total. */
  const [type, setType] = useState<PaymentType | null>(null);
  const [pickupDate, setPickupDate] = useState("");
  const [busy, setBusy] = useState<"order" | "send" | "cancel" | null>(null);
  const [photo, setPhoto] = useState<{ file: File; preview: string } | null>(null);
  const [reference, setReference] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    let alive = true;
    getOrderChoiceAction(shopId, productId)
      .then((res) => {
        if (!alive) return;
        if (!res.success) return setError(res.error);
        setChoice(res.data);
        if (res.data.open) {
          setOrder(res.data.open);
          setQuantity(res.data.open.quantity);
          setType(res.data.open.paymentType);
          const day = res.data.open.pickupDate;
          if (day && day >= todayPH()) setPickupDate(day);
        }
      })
      .catch(() => alive && setError("Couldn't open the order. Check your connection and try again."));
    return () => {
      alive = false;
    };
  }, [shopId, productId]);

  const total = choice ? orderAmounts(choice.unitPrice, quantity, "FULL", choice.downPercent).total : 0;
  const amounts = choice && type ? orderAmounts(choice.unitPrice, quantity, type, choice.downPercent) : null;
  const paying = order && (order.status === "AWAITING_PAYMENT" || order.status === "REJECTED") && !changing;
  const checking = order?.status === "CHECKING";

  const start = async () => {
    if (!choice || !type || !pickupDate) return;
    setBusy("order");
    setError(null);
    try {
      const res = await createOrderAction({ shopId, productId, quantity, type, pickupDate, conversationId });
      if (!res.success) return setError(res.error);
      setOrder(res.order);
      setChanging(false);
      onChanged?.();
    } catch {
      setError("Couldn't start the order. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  };

  const send = async () => {
    if (!order || !photo) return;
    setBusy("send");
    setError(null);
    try {
      const { getCloudStorageProvider } = await import("@/lib/cloud-storage");
      const { shrinkImage } = await import("@/lib/shrink-image");
      const stored = await getCloudStorageProvider().uploadFile(await shrinkImage(photo.file), ORDER_PROOF_FOLDER);
      const res = await submitOrderProofAction(order.id, { url: stored.url, storageKey: stored.key, referenceNo: reference, acceptedTerms: true });
      if (!res.success) return setError(res.error);
      setSent(true);
      onChanged?.();
    } catch (e) {
      console.error("Receipt upload failed:", e);
      setError("Couldn't upload the picture. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  };

  const cancel = async () => {
    if (!order) return;
    setBusy("cancel");
    const res = await cancelMyOrderAction(order.id).catch(() => null);
    setBusy(null);
    if (!res?.success) return setError(res?.error ?? "Couldn't cancel the order.");
    toast.success("Order cancelled.");
    onChanged?.();
    onClose();
  };

  const title = sent ? "Receipt sent" : checking ? "Waiting for the shop" : paying ? "Pay with GCash" : "Reserve or buy";
  const left = choice?.maxQuantity ?? 1;

  return (
    <AdminDialog
      open
      onClose={() => !busy && onClose()}
      size="lg"
      title={title}
      description={choice ? `${choice.productName}, ${choice.shopName}` : undefined}
      footer={
        sent || checking ? (
          <Button variant="primary" onClick={onClose}>
            Close
          </Button>
        ) : paying ? (
          <>
            <Button variant="secondary" disabled={!!busy} onClick={() => setChanging(true)} className={order?.status === "REJECTED" ? "hidden" : undefined}>
              Change my order
            </Button>
            <Button variant="secondary-destructive" loading={busy === "cancel"} disabled={!!busy} onClick={cancel}>
              Cancel order
            </Button>
            <Button variant="primary" loading={busy === "send"} disabled={!photo || !agreed || !!busy} onClick={send}>
              Send receipt
            </Button>
          </>
        ) : choice ? (
          <>
            <Button variant="secondary" disabled={!!busy} onClick={() => (changing ? setChanging(false) : onClose())}>
              Back
            </Button>
            <Button variant="primary" loading={busy === "order"} disabled={!!busy || !type || !pickupDate} onClick={start}>
              Continue
            </Button>
          </>
        ) : undefined
      }
    >
      {error && (
        <div className="mb-4">
          <Banner variant="error" description={error} />
        </div>
      )}

      {!choice && !error && (
        <div className="flex justify-center py-10">
          <Loader />
        </div>
      )}

      {sent && (
        <div className="space-y-2 py-2">
          <p className="text-sm font-medium text-kumo-default">Your receipt was sent to {choice?.shopName}.</p>
          <p className="text-sm text-kumo-subtle">The shop will check it. You will be told in the chat and by a notice when it is accepted.</p>
        </div>
      )}

      {checking && !sent && (
        <p className="py-2 text-sm text-kumo-subtle">
          Your receipt for order {order?.orderNumber} is waiting for the shop to check. You will be told in the chat and by a notice.
        </p>
      )}

      {choice && !sent && !checking && !paying && (
        <div className="space-y-5">
          <p className="text-sm text-kumo-subtle">
            {peso(choice.unitPrice)} each. {choice.stock === null ? "Ask the shop about stock." : `${choice.stock} available.`}
          </p>
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium text-kumo-default">How many</span>
            <Button size="sm" variant="secondary" shape="square" icon={<Minus />} aria-label="One less" disabled={quantity <= 1} onClick={() => setQuantity((q) => Math.max(1, q - 1))} />
            <span className="min-w-8 text-center text-lg font-semibold tabular-nums text-kumo-default" aria-live="polite">
              {quantity}
            </span>
            <Button size="sm" variant="secondary" shape="square" icon={<Plus />} aria-label="One more" disabled={quantity >= left} onClick={() => setQuantity((q) => Math.min(left, q + 1))} />
          </div>
          <div className="rounded-lg bg-kumo-recessed p-4">
            <p className="text-sm text-kumo-subtle">
              Total for {quantity} {quantity === 1 ? "piece" : "pieces"}
            </p>
            <p className="text-2xl font-semibold tabular-nums text-kumo-default" aria-live="polite">
              {peso(total)}
            </p>
          </div>
          <div className="space-y-2">
            <p id="how-to-pay" className="text-sm font-semibold text-kumo-default">
              How do you want to pay?
            </p>
            <div role="radiogroup" aria-labelledby="how-to-pay" className="grid gap-2">
              {TYPES.map((t) => {
                const a = orderAmounts(choice.unitPrice, quantity, t.type, choice.downPercent);
                const on = type === t.type;
                return (
                  <button
                    key={t.type}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setType(t.type)}
                    className={cn(
                      "cursor-pointer rounded-lg border p-3 text-left",
                      on ? "border-kumo-brand ring-1 ring-kumo-brand" : "border-kumo-line hover:bg-kumo-tint",
                    )}
                  >
                    <span className="block text-sm font-semibold text-kumo-default">{t.title(peso(a.amountDue))}</span>
                    <span className="block text-sm text-kumo-subtle">{t.text(peso(a.balance), choice.downPercent)}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="space-y-2">
            <Input
              type="date"
              label="When will you pick it up?"
              value={pickupDate}
              min={todayPH()}
              max={addDays(todayPH(), choice.pickupDays)}
              onChange={(e) => setPickupDate(e.target.value)}
              className="w-full sm:w-64"
            />
            <p className="text-sm text-kumo-subtle">{pickupRule(choice.graceDays, choice.refundDown)}</p>
          </div>
          {amounts && (
            <p className="text-sm text-kumo-default">
              You pay <span className="font-semibold">{peso(amounts.amountDue)}</span> now
              {amounts.balance > 0 ? `, and ${peso(amounts.balance)} when you pick it up.` : "."}
            </p>
          )}
        </div>
      )}

      {order && paying && !sent && (
        <div className="space-y-5">
          {order.status === "REJECTED" && order.rejectReason && <Banner variant="error" description={`The shop did not accept your receipt: ${order.rejectReason}`} />}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-kumo-line bg-kumo-recessed p-4">
            <div>
              <p className="text-sm text-kumo-subtle">
                {order.quantity} x {order.productName}, {order.paymentType === "DOWN" ? "down payment" : "full payment"}
              </p>
              <p className="text-2xl font-semibold tabular-nums text-kumo-default">{peso(order.amountDue)}</p>
              {order.pickupDate && <p className="text-sm text-kumo-subtle">Pickup on {showDay(order.pickupDate)}</p>}
            </div>
            <Button size="sm" variant="secondary" icon={<Copy />} onClick={() => copy(order.amountDue.toFixed(2), "Amount")}>
              Copy amount
            </Button>
          </div>

          {order.pay && (
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-kumo-default">1. Pay {order.shopName} with GCash</h3>
              <div className="flex flex-wrap items-start gap-4">
                {order.pay.qrUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={order.pay.qrUrl} alt={`GCash QR code of ${order.shopName}`} className="size-40 rounded-lg border border-kumo-line bg-white object-contain p-1" />
                )}
                <dl className="min-w-0 flex-1 space-y-2 text-sm">
                  <div>
                    <dt className="text-kumo-subtle">Account name</dt>
                    <dd className="flex items-center gap-2 font-semibold text-kumo-default">
                      <span className="wrap-anywhere">{order.pay.gcashName}</span>
                      <Button size="sm" variant="ghost" shape="square" icon={<Copy />} aria-label="Copy account name" onClick={() => copy(order.pay!.gcashName, "Name")} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-kumo-subtle">GCash number</dt>
                    <dd className="flex items-center gap-2 font-semibold tabular-nums text-kumo-default">
                      {showGcashNumber(order.pay.gcashNumber)}
                      <Button size="sm" variant="ghost" shape="square" icon={<Copy />} aria-label="Copy GCash number" onClick={() => copy(order.pay!.gcashNumber, "Number")} />
                    </dd>
                  </div>
                </dl>
              </div>
              <p className="text-sm text-kumo-subtle">Scan the QR code or send the exact amount in your GCash app. Then take a screenshot of the receipt.</p>
            </section>
          )}

          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-kumo-default">2. Send your receipt</h3>
            <p className="text-sm text-kumo-subtle">A screenshot or photo that clearly shows the amount, date and reference number.</p>
            <div className="flex flex-wrap items-center gap-3">
              {photo && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photo.preview} alt="Your receipt" className="size-20 rounded-lg border border-kumo-line object-cover" />
              )}
              <Button variant="secondary" icon={<UploadSimple />} disabled={!!busy} onClick={() => document.getElementById("order-proof-file")?.click()}>
                {photo ? "Choose another picture" : "Choose picture"}
              </Button>
              <input
                id="order-proof-file"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) setPhoto({ file, preview: URL.createObjectURL(file) });
                }}
              />
            </div>
            <Input label="GCash reference number (optional)" value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} className="w-full" />
          </section>

          <section className="space-y-2">
            <h3 id="order-terms" className="text-sm font-semibold text-kumo-default">
              Terms and Conditions
            </h3>
            <div role="region" aria-labelledby="order-terms" tabIndex={0} className="max-h-40 overflow-y-auto rounded-lg border border-kumo-line p-3 focus-visible:ring-2 focus-visible:ring-primary">
              <ol className="list-decimal space-y-2 pl-5 text-sm text-kumo-subtle">
                {orderTerms(order.graceDays, order.refundDown).map((term) => (
                  <li key={term}>{term}</li>
                ))}
              </ol>
            </div>
            <Checkbox label="I have read and agree to the Terms and Conditions." checked={agreed} disabled={!!busy} onCheckedChange={(v) => setAgreed(v === true)} />
          </section>
        </div>
      )}
    </AdminDialog>
  );
}
