"use client";

import { DocumentChecklist } from "@/components/tenant/document-checklist";
import { RequestedDocuments } from "@/components/tenant/requested-documents";

/** Home workspace: only the documents the mall office requires (Admin > Documents), then files sent earlier. */
export default function TenantDocumentsPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6 sm:p-8">
      <header>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-kumo-default sm:text-3xl">Documents</h1>
        <p className="mt-1 max-w-2xl text-sm text-kumo-subtle">
          The documents the mall office requires from your shop. Only you and the mall office can open the files you upload.
        </p>
      </header>
      <RequestedDocuments />
      <DocumentChecklist />
    </div>
  );
}
