"use client";

import { useState } from "react";
import { Button, InputArea, cn } from "@cloudflare/kumo";
import { ArrowSquareOut, ArrowUUpLeft } from "@phosphor-icons/react";
import { toast } from "sonner";
import { getTenantDocumentLinkAction } from "@/app/actions/leasing";
import { returnTenantDocumentAction } from "@/app/actions/tenant-documents";
import { formatPHDate } from "@/lib/ph-date";
import { RETURN_REASON_MAX, TENANT_DOCUMENTS, documentCheck, permitText } from "@/lib/tenant-onboarding";

type Doc = {
  type: string;
  name: string;
  uploadedAt: string | null;
  expiresOn: string | null;
  returned?: { reason: string; at: string } | null;
};

const ymdText = (ymd: string) => formatPHDate(`${ymd}T00:00:00+08:00`);

/**
 * Tenant Monitoring: the business documents a tenant gave, each opened by a
 * 5-minute link. The mall office can send one back with a reason.
 */
export function TenantDocuments({
  tenantId,
  documents,
  check,
  canReturn = false,
  onReturned,
}: {
  tenantId: string;
  documents: Doc[];
  check?: ReturnType<typeof documentCheck>;
  canReturn?: boolean;
  onReturned?: (type: string, reason: string) => void;
}) {
  const [opening, setOpening] = useState<string | null>(null);
  /** The document being sent back, and the reason typed for it. */
  const [sending, setSending] = useState<{ type: string; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const open = async (type: string) => {
    // Open the tab first so the browser doesn't block it, then point it at the file.
    const tab = window.open("", "_blank");
    setOpening(type);
    try {
      const res = await getTenantDocumentLinkAction(tenantId, type);
      if (!res.success) {
        tab?.close();
        toast.error(res.error);
        return;
      }
      if (tab) {
        tab.opener = null;
        tab.location.href = res.url;
      } else window.location.assign(res.url);
    } finally {
      setOpening(null);
    }
  };

  const sendBack = async () => {
    if (!sending) return;
    setBusy(true);
    const res = await returnTenantDocumentAction(tenantId, sending.type, sending.reason);
    setBusy(false);
    if (!res.success) return void toast.error(res.error);
    toast.success("Sent back. The tenant was told what to upload again.");
    onReturned?.(sending.type, sending.reason.trim());
    setSending(null);
  };

  const permitNote = check ? permitText(check.permitState, check.permitDays, check.expiresOn, ymdText) : null;

  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-kumo-default">Business documents</h3>
        <p className="text-sm text-kumo-subtle">
          Uploaded by the tenant. They can replace them from their dashboard.
          {canReturn ? " Send one back if it can't be accepted, and say why." : ""}
        </p>
      </div>
      {(check?.missing.length || check?.returned.length || permitNote) && (
        <p
          className={cn(
            "rounded-lg border p-3 text-sm",
            check?.missing.length || check?.returned.length || check?.permitState === "EXPIRED"
              ? "border-kumo-danger/40 bg-kumo-danger/5 text-kumo-danger"
              : "border-kumo-warning/40 bg-kumo-warning/5 text-kumo-warning",
          )}
        >
          {check?.missing.length ? `Missing: ${check.missing.join(", ")}. ` : ""}
          {check?.returned.length ? `Sent back, waiting for a new upload: ${check.returned.join(", ")}. ` : ""}
          {permitNote ? `${permitNote}. ` : ""}
          The tenant uploads them from their dashboard.
        </p>
      )}
      <ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
        {TENANT_DOCUMENTS.map((t) => {
          const d = documents.find((x) => x.type === t.type);
          const typing = sending?.type === t.type;
          return (
            <li key={t.type} className="space-y-3 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-kumo-default">{t.label}</p>
                  {d ? (
                    <>
                      <p className="truncate text-xs text-kumo-subtle">
                        {d.name}
                        {d.uploadedAt ? `, uploaded ${formatPHDate(d.uploadedAt)}` : ""}
                        {d.expiresOn ? `, valid until ${ymdText(d.expiresOn)}` : t.type === "BUSINESS_PERMIT" ? ", no expiry date given" : ""}
                      </p>
                      {d.returned && <p className="text-xs font-medium text-kumo-danger">Sent back: {d.returned.reason}</p>}
                    </>
                  ) : (
                    <p className={cn("text-xs", t.required ? "font-medium text-kumo-danger" : "text-kumo-subtle")}>
                      {t.required ? "Not on file" : "Not uploaded (optional)"}
                    </p>
                  )}
                </div>
                {d && (
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" icon={<ArrowSquareOut />} loading={opening === t.type} onClick={() => open(t.type)}>
                      Open
                    </Button>
                    {canReturn && !d.returned && !typing && (
                      <Button size="sm" variant="secondary" icon={<ArrowUUpLeft />} onClick={() => setSending({ type: t.type, reason: "" })}>
                        Send back
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {typing && (
                <div className="space-y-2">
                  <InputArea
                    label={`Why the ${t.label} can't be accepted`}
                    description="The tenant sees this and uploads it again."
                    rows={2}
                    maxLength={RETURN_REASON_MAX}
                    value={sending.reason}
                    onValueChange={(v) => setSending({ type: t.type, reason: v })}
                    className="w-full"
                  />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setSending(null)} disabled={busy}>
                      Cancel
                    </Button>
                    <Button size="sm" variant="primary" loading={busy} disabled={sending.reason.trim().length < 3} onClick={sendBack}>
                      Send back
                    </Button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
