"use client";

import { useEffect, useState } from "react";
import { Banner, Button, Checkbox, Loader, cn } from "@cloudflare/kumo";
import { Copy, DownloadSimple, UploadSimple } from "@phosphor-icons/react";
import { toast } from "sonner";
import { AdminDialog } from "@/components/admin/page-kit";
import { submitDepositSlip } from "@/app/actions/finance";
import { getQrPaymentsAction } from "@/app/actions/qr-payments";
import type { BillToPay } from "@/app/actions/workspace";
import { peso } from "@/lib/leasing";
import { PROOF_FOLDER, PROOF_TERMS, type QrPayment } from "@/lib/payment-proof";

/** The choice for a bank deposit made without any of the QR codes. */
const SLIP = "slip";

async function copy(value: string, what: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`${what} copied`);
  } catch {
    // Browsers block copying on a plain http address.
    toast.error(`Couldn't copy. Type the ${what.toLowerCase()} instead.`);
  }
}

/** Saves the QR picture, so it can be scanned from the gallery in a GCash or bank app. */
async function downloadQr(way: QrPayment) {
  const name = `SR-Mall-${way.method.replace(/[^a-z0-9]+/gi, "-")}-QR`;
  try {
    const res = await fetch(way.imageUrl);
    if (!res.ok) throw new Error(String(res.status));
    const blob = await res.blob();
    const ext = blob.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${name}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    // The picture host may not allow downloads from this page: open it so it can be saved by hand.
    window.open(way.imageUrl, "_blank", "noopener");
    toast.info("The QR code opened in a new tab. Press and hold or right-click it to save it.");
  }
}

/** Pay one bill online with a proof picture. */
export function PayBillDialog({ bill, onClose, onSent }: { bill: BillToPay; onClose: () => void; onSent: () => void }) {
  return (
    <ProofDialog
      title={bill.officeNote ? "Send proof again" : "Pay bill"}
      description={`${bill.invoiceNumber}, ${bill.description}`}
      amount={bill.amount}
      officeNote={bill.officeNote}
      // The window only sends once the terms are ticked.
      submit={(proof) => submitDepositSlip(bill.id, proof.url, proof.storageKey, proof.method, true)}
      onClose={onClose}
      onSent={onSent}
    />
  );
}

/** The uploaded proof, ready to be saved. */
export type SentProof = { url: string; storageKey: string; method?: string };

/**
 * Pay online: pick a QR code, pay in your own app or bank, then send a picture
 * of the proof. The office checks it before the payment counts.
 */
export function ProofDialog({
  title,
  description,
  amount,
  officeNote,
  children,
  submit,
  onClose,
  onSent,
}: {
  title: string;
  description: string;
  amount: number;
  officeNote?: string | null;
  /** Shown above the amount, for choices that change it. */
  children?: React.ReactNode;
  submit: (proof: SentProof) => Promise<{ success: boolean; error?: string }>;
  onClose: () => void;
  onSent: () => void;
}) {
  const [ways, setWays] = useState<QrPayment[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [choice, setChoice] = useState<string | null>(null);
  const [photo, setPhoto] = useState<{ file: File; preview: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [agreed, setAgreed] = useState(false);

  useEffect(() => {
    let alive = true;
    getQrPaymentsAction().then((res) => {
      if (!alive) return;
      if (!res.success) setLoadError(res.error);
      const items = res.success ? res.data.items : [];
      setWays(items);
      setChoice(items[0]?.id ?? SLIP);
    });
    return () => {
      alive = false;
    };
  }, []);

  // The preview address is freed when the picture changes or the window closes.
  useEffect(() => () => void (photo && URL.revokeObjectURL(photo.preview)), [photo]);

  const way = ways?.find((w) => w.id === choice) ?? null;

  const send = async () => {
    if (!photo || !agreed || sending) return;
    setSending(true);
    setError(null);
    try {
      const { getCloudStorageProvider } = await import("@/lib/cloud-storage");
      const { shrinkImage } = await import("@/lib/shrink-image");
      const stored = await getCloudStorageProvider().uploadFile(await shrinkImage(photo.file), PROOF_FOLDER);
      const res = await submit({ url: stored.url, storageKey: stored.key, method: way?.method });
      if (!res.success) {
        setError(res.error || "Couldn't send the proof.");
        return;
      }
      toast.success("Proof sent. The mall office will check it.");
      onSent();
    } catch (e) {
      console.error("Proof upload failed:", e);
      setError("Couldn't upload the picture. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <AdminDialog
      open
      onClose={() => !sending && onClose()}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="secondary" disabled={sending} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={sending} disabled={!photo || !ways || !agreed} onClick={send}>
            Send proof
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {officeNote && <Banner variant="error" description={officeNote} />}
        {children}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-kumo-line bg-kumo-recessed p-4">
          <div>
            <p className="text-sm text-kumo-subtle">Amount to pay</p>
            <p className="text-2xl font-semibold tabular-nums text-kumo-default">{peso(amount)}</p>
          </div>
        </div>

        {!ways ? (
          <div className="flex justify-center py-6">
            <Loader />
          </div>
        ) : (
          <>
            {loadError && <Banner variant="error" description={`${loadError} You can still upload your proof.`} />}
            {ways.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-semibold text-kumo-default">1. Choose how you will pay</legend>
                <div className="flex flex-wrap gap-2 pt-2">
                  {[...ways.map((w) => ({ id: w.id, label: w.method })), { id: SLIP, label: "Bank deposit slip" }].map((o) => (
                    <label
                      key={o.id}
                      className={cn(
                        "cursor-pointer rounded-lg border px-4 py-2 text-sm font-medium text-kumo-default has-focus-visible:ring-2",
                        choice === o.id ? "border-kumo-brand ring-1 ring-kumo-brand" : "border-kumo-line hover:bg-kumo-tint",
                      )}
                    >
                      <input type="radio" name="pay-with" className="sr-only" checked={choice === o.id} onChange={() => setChoice(o.id)} />
                      {o.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {way ? (
              <div className="space-y-3 rounded-lg border border-kumo-line p-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={way.imageUrl} alt={`${way.method} QR code`} className="mx-auto max-h-72 w-full max-w-72 rounded-lg bg-white object-contain" />
                <dl className="space-y-1 text-center">
                  <dt className="sr-only">Account name</dt>
                  <dd className="text-sm font-semibold text-kumo-default wrap-anywhere">{way.accountName}</dd>
                  <dt className="sr-only">Account number</dt>
                  <dd className="text-lg font-semibold tabular-nums text-kumo-default wrap-anywhere">{way.accountNumber}</dd>
                </dl>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button size="sm" variant="secondary" icon={<Copy />} onClick={() => copy(way.accountNumber, "Account number")}>
                    Copy number
                  </Button>
                  <Button size="sm" variant="secondary" icon={<DownloadSimple />} onClick={() => downloadQr(way)}>
                    Download QR code
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-kumo-subtle">Deposit the amount to the mall&apos;s bank account, then upload a photo of the deposit slip.</p>
            )}

            <div className="space-y-2">
              <p className="text-sm font-semibold text-kumo-default">{ways.length > 0 ? "2. " : ""}Upload your proof of payment</p>
              <p className="text-sm text-kumo-subtle">
                A screenshot or photo that clearly shows the amount, date and reference number.
              </p>
              {photo && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photo.preview} alt="Your proof of payment" className="max-h-64 w-full rounded-lg border border-kumo-line object-contain" />
              )}
              <Button variant="secondary" icon={<UploadSimple />} disabled={sending} onClick={() => document.getElementById("proof-file")?.click()}>
                {photo ? "Choose another picture" : "Choose picture"}
              </Button>
              <input
                id="proof-file"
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

            <div className="space-y-2">
              <h3 id="proof-terms" className="text-sm font-semibold text-kumo-default">
                Terms and Conditions
              </h3>
              <div
                role="region"
                aria-labelledby="proof-terms"
                tabIndex={0}
                className="max-h-44 overflow-y-auto rounded-lg border border-kumo-line p-3 focus-visible:ring-2 focus-visible:ring-primary"
              >
                <ol className="list-decimal space-y-2 pl-5 text-sm text-kumo-subtle">
                  {PROOF_TERMS.map((term) => (
                    <li key={term}>{term}</li>
                  ))}
                </ol>
              </div>
              <Checkbox
                label="I have read and agree to the Terms and Conditions."
                checked={agreed}
                disabled={sending}
                onCheckedChange={(v) => setAgreed(v === true)}
              />
            </div>
            {error && <Banner variant="error" description={error} />}
            <p className="text-sm text-kumo-subtle">You can also pay at the SR Mall management office.</p>
          </>
        )}
      </div>
    </AdminDialog>
  );
}
