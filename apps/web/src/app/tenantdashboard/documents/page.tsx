"use client";

import { DocumentChecklist } from "@/components/tenant/document-checklist";
import { RequestedDocuments } from "@/components/tenant/requested-documents";

/** Home workspace: the owner's business documents, which they can replace. */
export default function TenantDocumentsPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6 sm:p-8">
      <header>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-kumo-default sm:text-3xl">Documents</h1>
        <p className="mt-1 max-w-2xl text-sm text-kumo-subtle">
          The business documents the mall office keeps for your shop. Only you and the mall office can open them. Upload a
          new file when one is renewed or changed.
        </p>
      </header>
      <DocumentChecklist />
      <RequestedDocuments />
    </div>
  );
}
