"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Banner } from "@cloudflare/kumo";
import { getMyDocumentsAction } from "@/app/actions/tenant-documents";
import { formatPHDate } from "@/lib/ph-date";
import { permitText } from "@/lib/tenant-onboarding";

/** Tenant home: a short note when documents are missing or the business permit is running out. */
export function DocumentsReminder() {
  const [text, setText] = useState<{ words: string; urgent: boolean } | null>(null);

  useEffect(() => {
    let alive = true;
    getMyDocumentsAction().then((res) => {
      if (!alive || !res.success || !res.data.check.needsAction) return;
      const c = res.data.check;
      const permit = permitText(c.permitState, c.permitDays, c.expiresOn, (d) => formatPHDate(`${d}T00:00:00+08:00`));
      const words = [c.missing.length ? `Please upload your ${c.missing.join(", ")}.` : "", permit ? `${permit}.` : ""]
        .filter(Boolean)
        .join(" ");
      setText({ words, urgent: c.missing.length > 0 || c.permitState === "EXPIRED" });
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!text) return null;
  return (
    <Banner
      variant={text.urgent ? "error" : "default"}
      description={
        <>
          {text.words}{" "}
          <Link href="/tenantdashboard/documents" className="font-medium underline">
            Go to Documents
          </Link>
        </>
      }
    />
  );
}
