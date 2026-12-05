"use client";

/** Orders, Payment settings: the shop's GCash details and the two switches. */
import { useState } from "react";
import { Banner, Button, Input, Select, Switch } from "@cloudflare/kumo";
import { FloppyDisk } from "@phosphor-icons/react";
import { toast } from "sonner";
import { saveShopPaymentSettingsAction } from "@/app/actions/shop-orders";
import { Panel } from "@/components/admin/page-kit";
import { UploadBox } from "@/components/storefront/upload-box";
import { DOWN_PERCENT, GCASH_LIMITS, GRACE_DAYS, PICKUP_DAYS, SHOP_QR_FOLDER, normalizeGcashNumber, showGcashNumber, type ShopPaymentSettingsData } from "@/lib/shop-orders";

const daysWord = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
const PICKUP_ITEMS = Object.fromEntries(Array.from({ length: PICKUP_DAYS.max - PICKUP_DAYS.min + 1 }, (_, i) => [String(PICKUP_DAYS.min + i), daysWord(PICKUP_DAYS.min + i)]));
const GRACE_ITEMS = Object.fromEntries(GRACE_DAYS.map((n) => [String(n), daysWord(n)]));
const PERCENTS = Array.from({ length: (DOWN_PERCENT.max - DOWN_PERCENT.min) / 10 + 1 }, (_, i) => DOWN_PERCENT.min + i * 10);

export function OrderSettings({ saved, onSaved }: { saved: ShopPaymentSettingsData; onSaved: () => void }) {
  const [form, setForm] = useState<ShopPaymentSettingsData>({ ...saved, gcashNumber: saved.gcashNumber ? showGcashNumber(saved.gcashNumber) : "" });
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<ShopPaymentSettingsData>) => setForm((f) => ({ ...f, ...patch }));

  const numberOk = normalizeGcashNumber(form.gcashNumber) !== null;
  const ready = form.gcashName.trim() !== "" && numberOk;

  const percents = PERCENTS.includes(form.downPaymentPercent) ? PERCENTS : [...PERCENTS, form.downPaymentPercent].sort((a, b) => a - b);
  const percentItems = Object.fromEntries(percents.map((p) => [String(p), `${p}% of the price`]));

  const uploadQr = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const { getCloudStorageProvider } = await import("@/lib/cloud-storage");
      const { shrinkImage } = await import("@/lib/shrink-image");
      const stored = await getCloudStorageProvider().uploadFile(await shrinkImage(file), SHOP_QR_FOLDER);
      set({ qrUrl: stored.url, qrKey: stored.key });
    } catch (e) {
      console.error("QR upload failed:", e);
      setError("Couldn't upload the QR picture. Check your connection and try again.");
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await saveShopPaymentSettingsAction(form);
      if (!res.success) return setError(res.error);
      toast.success("Payment settings saved");
      onSaved();
    } catch {
      setError("Couldn't save. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid items-start gap-6 lg:grid-cols-5">
      <Panel
        className="lg:col-span-3"
        title="GCash details"
        description="Shoppers see these only while they are paying you. They are never shown on public pages."
        actions={
          <Button variant="primary" icon={<FloppyDisk />} loading={saving} disabled={saving || uploading} onClick={save}>
            Save
          </Button>
        }
      >
        <div className="space-y-4">
          {error && <Banner variant="error" description={error} />}
          <Input
            label="GCash account name"
            value={form.gcashName}
            maxLength={GCASH_LIMITS.name}
            onChange={(e) => set({ gcashName: e.target.value })}
            placeholder="The name on your GCash"
            className="w-full"
          />
          <Input
            label="GCash number"
            inputMode="tel"
            value={form.gcashNumber}
            onChange={(e) => set({ gcashNumber: e.target.value })}
            placeholder="0917 123 4567"
            description={form.gcashNumber && !numberOk ? "Use a Philippine mobile number, like 0917 123 4567." : undefined}
            className="w-full"
          />
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-kumo-default">GCash QR code (picture)</p>
            <div className="flex flex-wrap items-center gap-3">
              <UploadBox url={form.qrUrl ?? ""} accept="image/*" label="Add QR picture" alt="Your GCash QR code" className="size-32" onFile={uploadQr} />
              {form.qrUrl && (
                <Button size="sm" variant="secondary-destructive" onClick={() => set({ qrUrl: null, qrKey: null })}>
                  Remove
                </Button>
              )}
              {uploading && <span className="text-sm text-kumo-subtle">Uploading...</span>}
            </div>
            <p className="text-sm text-kumo-subtle">In GCash, open your QR and save a screenshot. Shoppers can scan it or use your number.</p>
          </div>
          <Select
            label="Down payment"
            description="What a shopper pays now to reserve. They pay the rest when they pick it up."
            value={String(form.downPaymentPercent)}
            items={percentItems}
            onValueChange={(v) => v && set({ downPaymentPercent: Number(v) })}
            className="w-full sm:w-64"
          >
            {Object.entries(percentItems).map(([value, label]) => (
              <Select.Option key={value} value={value}>
                {label}
              </Select.Option>
            ))}
          </Select>
          <Select
            label="Pickup can be chosen up to"
            description="How far ahead a shopper may set the pickup date."
            value={String(form.pickupDays)}
            items={PICKUP_ITEMS}
            onValueChange={(v) => v && set({ pickupDays: Number(v) })}
            className="w-full sm:w-64"
          >
            {Object.entries(PICKUP_ITEMS).map(([value, label]) => (
              <Select.Option key={value} value={value}>
                {label}
              </Select.Option>
            ))}
          </Select>
          <Select
            label="Wait after the pickup date"
            description="After this, the order shows as Not picked up and you may cancel it."
            value={String(form.graceDays)}
            items={GRACE_ITEMS}
            onValueChange={(v) => v && set({ graceDays: Number(v) })}
            className="w-full sm:w-64"
          >
            {Object.entries(GRACE_ITEMS).map(([value, label]) => (
              <Select.Option key={value} value={value}>
                {label}
              </Select.Option>
            ))}
          </Select>
        </div>
      </Panel>

      <Panel className="lg:col-span-2" title="Switches" description="Click Save to apply them.">
        <div className="space-y-5">
          <div className="space-y-1">
            <Switch label="Auto reply with stock" checked={form.autoReply} onCheckedChange={(v) => set({ autoReply: Boolean(v) })} />
            <p className="text-sm text-kumo-subtle">When a shopper asks "Is it available?", the shop answers with how many are left. Turn it off to answer everyone yourself.</p>
          </div>
          <div className="space-y-1">
            <Switch label="Return down payments" checked={form.refundDown} onCheckedChange={(v) => set({ refundDown: Boolean(v) })} />
            <p className="text-sm text-kumo-subtle">
              {form.refundDown
                ? "An item not picked up: you return the down payment."
                : "An item not picked up: you keep the down payment. Shoppers are told before they pay. Check consumer protection rules before using this."}{" "}
              Full payments are always returned.
            </p>
          </div>
          <div className="space-y-1">
            <Switch
              label="Accept reservations"
              checked={form.acceptReservations}
              disabled={!ready && !form.acceptReservations}
              onCheckedChange={(v) => set({ acceptReservations: Boolean(v) })}
            />
            <p className="text-sm text-kumo-subtle">
              Shoppers get a "Reserve or buy" button in the chat.{" "}
              {ready ? "Approving a receipt takes the pieces off your stock." : "Add your GCash name and number first."}
            </p>
          </div>
        </div>
      </Panel>
    </div>
  );
}
