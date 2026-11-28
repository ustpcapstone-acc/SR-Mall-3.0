"use client";

import { useEffect, useState } from "react";
import { Banner, Button, Input, Loader, Select } from "@cloudflare/kumo";
import { Plus, QrCode, Trash, UploadSimple } from "@phosphor-icons/react";
import { toast } from "sonner";
import { AdminDialog } from "@/components/admin/page-kit";
import { getQrPaymentsAction, saveQrPaymentsAction } from "@/app/actions/qr-payments";
import { QR_FOLDER, QR_LIMITS, QR_METHODS, type QrPayment, type QrPaymentList } from "@/lib/payment-proof";
import { formatPHDateTime } from "@/lib/ph-date";

const METHOD_ITEMS = Object.fromEntries(QR_METHODS.map((m) => [m, m]));

const blank = (): QrPayment => ({
  // randomUUID is missing on a plain http address such as the 192.168 one.
  id: `qr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  method: "GCash",
  accountName: "",
  accountNumber: "",
  imageUrl: "",
  imageKey: "",
});

/** The button and window where staff add the QR codes tenants pay with. */
export function QrPaymentsButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" icon={<QrCode />} onClick={() => setOpen(true)}>
        Payment QR codes
      </Button>
      {open && <QrPaymentsDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function QrPaymentsDialog({ onClose }: { onClose: () => void }) {
  const [saved, setSaved] = useState<QrPaymentList | null>(null);
  const [rows, setRows] = useState<QrPayment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    getQrPaymentsAction().then((res) => {
      if (!alive) return;
      if (!res.success) return setError(res.error);
      setSaved(res.data);
      setRows(res.data.items.length ? res.data.items : [blank()]);
    });
    return () => {
      alive = false;
    };
  }, []);

  const change = (id: string, patch: Partial<QrPayment>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const upload = async (id: string, file: File) => {
    setUploading(id);
    setError(null);
    try {
      const { getCloudStorageProvider } = await import("@/lib/cloud-storage");
      // Sent as it is: shrinking could blur a QR code until phones can't read it.
      const stored = await getCloudStorageProvider().uploadFile(file, QR_FOLDER);
      change(id, { imageUrl: stored.url, imageKey: stored.key });
    } catch (e) {
      console.error("QR upload failed:", e);
      setError("Couldn't upload the QR picture. Use a JPG or PNG and try again.");
    } finally {
      setUploading(null);
    }
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      // A row nobody filled in is left out.
      const res = await saveQrPaymentsAction(rows.filter((r) => r.accountName.trim() || r.accountNumber.trim() || r.imageUrl));
      if (!res.success) return setError(res.error);
      toast.success("Payment QR codes saved. Tenants see them when they pay a bill.");
      onClose();
    } catch {
      setError("Couldn't save. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminDialog
      open
      onClose={() => !saving && onClose()}
      size="lg"
      title="Payment QR codes"
      description="Tenants see these when they pay a bill. Check every name and number before saving."
      footer={
        <>
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} disabled={!saved || uploading !== null} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Banner variant="error" description={error} />}
        {!saved ? (
          !error && (
            <div className="flex justify-center py-10">
              <Loader />
            </div>
          )
        ) : (
          <>
            {saved.updatedAt && (
              <p className="text-sm text-kumo-subtle">
                Last saved by {saved.updatedBy || "staff"}, {formatPHDateTime(saved.updatedAt)}.
              </p>
            )}
            {rows.length === 0 && <p className="text-sm text-kumo-subtle">No ways to pay online. Tenants can still upload a proof.</p>}
            <ul className="space-y-3">
              {rows.map((row, index) => (
                <li key={row.id} className="grid gap-4 rounded-lg border border-kumo-line p-4 sm:grid-cols-[9rem_1fr]">
                  <div className="space-y-2">
                    {row.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={row.imageUrl} alt={`${row.method} QR code`} className="aspect-square w-36 rounded-lg border border-kumo-line bg-white object-contain" />
                    ) : (
                      <div className="flex aspect-square w-36 items-center justify-center rounded-lg border border-dashed border-kumo-line text-sm text-kumo-subtle">
                        No picture
                      </div>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<UploadSimple />}
                      loading={uploading === row.id}
                      disabled={uploading !== null}
                      onClick={() => document.getElementById(`qr-file-${row.id}`)?.click()}
                    >
                      {row.imageUrl ? "Change picture" : "Upload QR"}
                    </Button>
                    <input
                      id={`qr-file-${row.id}`}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) void upload(row.id, file);
                      }}
                    />
                  </div>
                  <div className="space-y-3">
                    <Select
                      label="Pay with"
                      value={row.method}
                      items={METHOD_ITEMS}
                      onValueChange={(v) => change(row.id, { method: (v as QrPayment["method"]) || "GCash" })}
                      className="w-full"
                    >
                      {QR_METHODS.map((m) => (
                        <Select.Option key={m} value={m}>
                          {m}
                        </Select.Option>
                      ))}
                    </Select>
                    <div className="grid">
                      <Input label="Account name" value={row.accountName} maxLength={QR_LIMITS.name} onChange={(e) => change(row.id, { accountName: e.target.value })} />
                    </div>
                    <div className="grid">
                      <Input label="Account number" value={row.accountNumber} maxLength={QR_LIMITS.number} onChange={(e) => change(row.id, { accountNumber: e.target.value })} />
                    </div>
                    <Button
                      size="sm"
                      variant="secondary-destructive"
                      icon={<Trash />}
                      aria-label={`Remove way to pay ${index + 1}`}
                      onClick={() => setRows((all) => all.filter((r) => r.id !== row.id))}
                    >
                      Remove
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
            <Button variant="secondary" icon={<Plus />} disabled={rows.length >= QR_LIMITS.rows} onClick={() => setRows((all) => [...all, blank()])}>
              Add another
            </Button>
          </>
        )}
      </div>
    </AdminDialog>
  );
}
