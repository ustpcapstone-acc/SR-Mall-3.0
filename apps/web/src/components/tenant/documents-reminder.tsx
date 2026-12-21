"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Banner, cn } from "@cloudflare/kumo";
import { getMyDocumentsAction } from "@/app/actions/tenant-documents";
import { DocumentChecklist, type DocumentsData } from "@/components/tenant/document-checklist";
import { RequestedDocuments } from "@/components/tenant/requested-documents";
import { formatPHDate } from "@/lib/ph-date";
import { documentCheck, permitText } from "@/lib/tenant-onboarding";

/**
 * Tenant home. Not verified yet: the "Verify your account" card with the
 * documents the admin requires. Verified: a short note when one is missing, sent
 * back, or the business permit is running out.
 */
export function DocumentsReminder() {
  const [data, setData] = useState<DocumentsData | null>(null);

  useEffect(() => {
    let alive = true;
    getMyDocumentsAction().then((res) => {
      if (alive && res.success) setData(res.data);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!data) return null;
  if (data.ended) {
    return (
      <Banner
        variant="default"
        description="Your lease has ended and your shop is closed. Your products, reviews and bills are kept. Contact the mall office to recover your shop."
      />
    );
  }
  if (!data.verified) return <VerifyAccountCard />;

  const c = data.check;
  const permit = permitText(c.permitState, c.permitDays, c.expiresOn, (d) => formatPHDate(`${d}T00:00:00+08:00`));
  const words = [
    c.returned.length ? `The mall office sent back your ${c.returned.join(", ")}.` : "",
    c.missing.length ? `Please upload your ${c.missing.join(", ")}.` : "",
    permit ? `${permit}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  if (!words) return null;
  return (
    <Banner
      variant={c.missing.length || c.returned.length || c.permitState === "EXPIRED" ? "error" : "default"}
      description={
        <>
          {words}{" "}
          <Link href="/tenantdashboard/documents" className="font-medium underline">
            Go to Documents
          </Link>
        </>
      }
    />
  );
}

function VerifyAccountCard() {
  const [check, setCheck] = useState<ReturnType<typeof documentCheck> | null>(null);

  const status = !check?.requiredCount
    ? null
    : check.ready
      ? "All required documents are in. Waiting for the mall office to check them."
      : check.returned.length
        ? `The mall office sent back your ${check.returned.join(", ")}. Please upload ${check.returned.length === 1 ? "it" : "them"} again.`
        : `${check.requiredDone} of ${check.requiredCount} required documents uploaded.`;

  return (
    <section className="space-y-4 rounded-xl border border-kumo-line bg-kumo-base p-5 sm:p-6">
      <div>
        <h2 className="text-lg font-semibold text-kumo-default">Verify your account</h2>
        <p className="mt-1 text-sm text-kumo-subtle">
          Upload the documents the mall office asks for. Once the mall office checks them, your account is verified and you can rent a
          space and use the whole dashboard.
        </p>
        {check && status && (
          <p className={cn("mt-2 text-sm font-medium", check.ready ? "text-kumo-default" : check.returned.length ? "text-kumo-danger" : "text-kumo-warning")}>
            {status}
          </p>
        )}
      </div>
      <RequestedDocuments heading={false} onLoaded={(list) => setCheck(documentCheck([], "", list))} />
      <DocumentChecklist />
    </section>
  );
}
