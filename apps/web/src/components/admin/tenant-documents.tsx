"use client";

import { useState } from "react";
import { Button, cn } from "@cloudflare/kumo";
import { ArrowSquareOut } from "@phosphor-icons/react";
import { toast } from "sonner";
import { getTenantDocumentLinkAction } from "@/app/actions/leasing";
import { formatPHDate } from "@/lib/ph-date";
import { TENANT_DOCUMENTS, documentCheck, permitText } from "@/lib/tenant-onboarding";

type Doc = { type: string; name: string; uploadedAt: string | null; expiresOn: string | null };

const ymdText = (ymd: string) => formatPHDate(`${ymd}T00:00:00+08:00`);

/** Tenant Monitoring: the business documents a tenant gave, each opened by a 5-minute link. */
export function TenantDocuments({
  tenantId,
  documents,
  check,
}: {
  tenantId: string;
  documents: Doc[];
  check?: ReturnType<typeof documentCheck>;
}) {
  const [opening, setOpening] = useState<string | null>(null);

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

  const permitNote = check ? permitText(check.permitState, check.permitDays, check.expiresOn, ymdText) : null;

  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-kumo-default">Business documents</h3>
        <p className="text-sm text-kumo-subtle">Uploaded by the tenant. They can replace them from their dashboard.</p>
      </div>
      {(check?.missing.length || permitNote) && (
        <p
          className={cn(
            "rounded-lg border p-3 text-sm",
            check?.missing.length || check?.permitState === "EXPIRED"
              ? "border-kumo-danger/40 bg-kumo-danger/5 text-kumo-danger"
              : "border-kumo-warning/40 bg-kumo-warning/5 text-kumo-warning",
          )}
        >
          {check?.missing.length ? `Missing: ${check.missing.join(", ")}. ` : ""}
          {permitNote ? `${permitNote}. ` : ""}
          Ask the tenant to upload it from Documents in their dashboard.
        </p>
      )}
      <ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
        {TENANT_DOCUMENTS.map((t) => {
          const d = documents.find((x) => x.type === t.type);
          return (
            <li key={t.type} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-kumo-default">{t.label}</p>
                {d ? (
                  <p className="truncate text-xs text-kumo-subtle">
                    {d.name}
                    {d.uploadedAt ? `, uploaded ${formatPHDate(d.uploadedAt)}` : ""}
                    {d.expiresOn ? `, valid until ${ymdText(d.expiresOn)}` : t.type === "BUSINESS_PERMIT" ? ", no expiry date given" : ""}
                  </p>
                ) : (
                  <p className={cn("text-xs", t.required ? "font-medium text-kumo-danger" : "text-kumo-subtle")}>
                    {t.required ? "Not on file" : "Not uploaded (optional)"}
                  </p>
                )}
              </div>
              {d && (
                <Button size="sm" variant="secondary" icon={<ArrowSquareOut />} loading={opening === t.type} onClick={() => open(t.type)}>
                  Open
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
