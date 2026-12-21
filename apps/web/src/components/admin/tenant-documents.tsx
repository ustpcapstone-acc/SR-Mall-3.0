"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, InputArea, cn } from "@cloudflare/kumo";
import { ArrowSquareOut, ArrowUUpLeft } from "@phosphor-icons/react";
import { toast } from "sonner";
import { getTenantDocumentLinkAction } from "@/app/actions/leasing";
import { returnTenantDocumentAction } from "@/app/actions/tenant-documents";
import { AssignedDocumentRow, type AssignedDocumentFile } from "@/components/admin/assigned-document-row";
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
 * Tenant Monitoring: the documents the admin requires from a tenant, then files
 * the tenant sent before that, each opened by a 5-minute link. The mall office
 * accepts a required one, or sends any back with a reason.
 */
export function TenantDocuments({
  tenantId,
  documents,
  assigned,
  check,
  canReturn = false,
  onReturned,
  onChanged,
}: {
  tenantId: string;
  documents: Doc[];
  assigned: AssignedDocumentFile[];
  check?: ReturnType<typeof documentCheck>;
  canReturn?: boolean;
  onReturned?: (type: string, reason: string) => void;
  /** Loads the tenant again after a required document changed. */
  onChanged: () => Promise<void>;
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
          Open each file, then accept it or send it back. To add or change what tenants must submit, go to the{" "}
          <Link href="/admindashboard/documents" className="text-kumo-link hover:underline">
            Documents page
          </Link>
          .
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
      {assigned.length === 0 ? (
        <p className="rounded-lg border border-kumo-line p-4 text-sm text-kumo-subtle">No required documents on file.</p>
      ) : (
        <ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
          {assigned.map((a) => (
            <AssignedDocumentRow
              key={a.id}
              row={a}
              canManage={canReturn}
              opening={opening === `required:${a.id}`}
              onOpen={() => open(`required:${a.id}`)}
              onChanged={onChanged}
            />
          ))}
        </ul>
      )}
      {documents.length > 0 && <h4 className="text-sm font-medium text-kumo-default">Files sent earlier</h4>}
      <ul className={cn("divide-y divide-kumo-line rounded-lg border border-kumo-line", !documents.length && "hidden")}>
        {TENANT_DOCUMENTS.filter((t) => documents.some((x) => x.type === t.type)).map((t) => {
          const d = documents.find((x) => x.type === t.type)!;
          const typing = sending?.type === t.type;
          return (
            <li key={t.type} className="space-y-3 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-kumo-default">{t.label}</p>
                  <p className="truncate text-xs text-kumo-subtle">
                    {d.name}
                    {d.uploadedAt ? `, uploaded ${formatPHDate(d.uploadedAt)}` : ""}
                    {d.expiresOn ? `, valid until ${ymdText(d.expiresOn)}` : t.type === "BUSINESS_PERMIT" ? ", no expiry date given" : ""}
                  </p>
                  {d.returned && <p className="text-xs font-medium text-kumo-danger">Sent back: {d.returned.reason}</p>}
                </div>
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
