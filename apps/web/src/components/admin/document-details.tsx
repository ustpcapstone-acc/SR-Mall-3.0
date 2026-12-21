"use client";

import { useState } from "react";
import { Button } from "@cloudflare/kumo";
import { openRequiredFormAction, type AdminRequiredDocument } from "@/app/actions/required-documents";
import { AdminDialog } from "@/components/admin/page-kit";
import { openInTab } from "@/components/documents/document-file";
import { fileSizeText, requirementLines } from "@/lib/required-documents";

/** One required document, as tenants are asked for it. Their files are checked in Tenant Monitoring. */
export function DocumentDetails({ doc, onClose }: { doc: AdminRequiredDocument; onClose: () => void }) {
  const [opening, setOpening] = useState(false);
  const lines = requirementLines(doc.requirements);

  const openForm = async () => {
    setOpening(true);
    await openInTab(() => openRequiredFormAction(doc.id));
    setOpening(false);
  };

  return (
    <AdminDialog
      open
      onClose={onClose}
      size="lg"
      title={doc.title}
      description={doc.description || undefined}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-5">
        <dl className="grid gap-4">
          <div className="min-w-0">
            <dt className="text-xs text-kumo-subtle">Attached form</dt>
            <dd className="text-sm text-kumo-default">
              {doc.file ? (
                <button
                  type="button"
                  disabled={opening}
                  onClick={openForm}
                  className="max-w-full cursor-pointer truncate text-left text-kumo-link hover:underline"
                >
                  {doc.file.name}, {fileSizeText(doc.file.size)}
                </button>
              ) : (
                "None"
              )}
            </dd>
          </div>
          {lines.length > 0 && (
            <div className="sm:col-span-2">
              <dt className="text-xs text-kumo-subtle">Requirements</dt>
              <dd>
                <ul className="list-disc space-y-0.5 break-words pl-5 text-sm text-kumo-default">
                  {lines.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </dd>
            </div>
          )}
        </dl>
      </div>
    </AdminDialog>
  );
}
