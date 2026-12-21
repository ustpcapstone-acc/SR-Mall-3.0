"use client";

import { useState } from "react";
import { Button, InputArea, cn } from "@cloudflare/kumo";
import { ArrowSquareOut, ArrowUUpLeft, Check, UploadSimple } from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  openRequiredDocumentAction,
  reviewRequiredDocumentAction,
  uploadForTenantAction,
  type AdminRequiredDocument,
  type AssignedTenant,
} from "@/app/actions/required-documents";
import { AdminDialog, EmptyNote } from "@/components/admin/page-kit";
import { FilePicker, openInTab, uploadDocument } from "@/components/documents/document-file";
import { formatPHDate, toPHDateInput } from "@/lib/ph-date";
import { fileSizeText, requiredDocState, requirementLines } from "@/lib/required-documents";
import { RETURN_REASON_MAX } from "@/lib/tenant-onboarding";
import { systemNow } from "@/lib/clock";

/** One required document: what was asked, and every tenant's copy to open, accept or send back. */
export function DocumentDetails({
  doc,
  onClose,
  onChanged,
}: {
  doc: AdminRequiredDocument;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [opening, setOpening] = useState(false);
  const lines = requirementLines(doc.requirements);

  const openForm = async () => {
    setOpening(true);
    await openInTab(() => openRequiredDocumentAction("FORM", doc.id));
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
        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs text-kumo-subtle">Deadline</dt>
            <dd className="text-sm text-kumo-default">{doc.dueOn ? formatPHDate(`${doc.dueOn}T00:00:00+08:00`) : "No deadline"}</dd>
          </div>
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

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-kumo-default">Tenants ({doc.tenants.length})</h3>
          <ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
            {doc.tenants.map((t) => (
              <TenantRow key={t.id} doc={doc} row={t} onChanged={onChanged} />
            ))}
            {!doc.tenants.length && (
              <li>
                <EmptyNote title="Not assigned yet">Edit the document to choose the tenants who must submit it.</EmptyNote>
              </li>
            )}
          </ul>
        </section>
      </div>
    </AdminDialog>
  );
}

function TenantRow({ doc, row, onChanged }: { doc: AdminRequiredDocument; row: AssignedTenant; onChanged: () => Promise<void> }) {
  /** What is open under the row: the reason box, or the upload box. */
  const [mode, setMode] = useState<"RETURN" | "UPLOAD" | null>(null);
  const [reason, setReason] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const state = requiredDocState(row.status, doc.dueOn, toPHDateInput(systemNow()));

  const run = async (name: string, work: () => Promise<{ success: boolean; error?: string }>, done: string) => {
    setBusy(name);
    try {
      const res = await work();
      if (!res.success) throw new Error(res.error);
      toast.success(done);
      setMode(null);
      setReason("");
      setFile(null);
    } catch (e) {
      toast.error((e instanceof Error && e.message) || "Something went wrong. Please try again.");
    } finally {
      // Also after a refusal: the tenant may have sent a newer file.
      await onChanged();
      setBusy(null);
    }
  };

  const open = async () => {
    setBusy("open");
    await openInTab(() => openRequiredDocumentAction("COPY", row.id));
    setBusy(null);
  };

  return (
    <li className="space-y-3 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium text-kumo-default">{row.shopName}</p>
          <p className="text-sm">
            <span className={cn("font-medium", state.tone)}>{state.label}</span>
          </p>
          {row.file && (
            <p className="break-all text-xs text-kumo-subtle">
              {row.file.name}, {fileSizeText(row.file.size)}
              {row.submittedAt ? `, submitted ${formatPHDate(row.submittedAt)}` : ""}
            </p>
          )}
          {row.status === "RETURNED" && row.returnedReason && (
            <p className="break-words text-xs font-medium text-kumo-danger">Reason: {row.returnedReason}</p>
          )}
        </div>
        {!mode && (
          <div className="flex flex-wrap gap-2">
            {row.file && (
              <Button size="sm" variant="secondary" icon={<ArrowSquareOut />} loading={busy === "open"} disabled={!!busy} onClick={open}>
                Open
              </Button>
            )}
            {row.status === "SUBMITTED" && (
              <Button
                size="sm"
                variant="primary"
                icon={<Check />}
                loading={busy === "accept"}
                disabled={!!busy}
                onClick={() =>
                  run("accept", () => reviewRequiredDocumentAction(row.id, row.submittedAt ?? "", "ACCEPTED"), "Accepted. The tenant was told.")
                }
              >
                Accept
              </Button>
            )}
            {(row.status === "SUBMITTED" || row.status === "ACCEPTED") && (
              <Button size="sm" variant="secondary" icon={<ArrowUUpLeft />} disabled={!!busy} onClick={() => setMode("RETURN")}>
                Send back
              </Button>
            )}
            {(row.status === "WAITING" || row.status === "RETURNED") && (
              <Button size="sm" variant="secondary" icon={<UploadSimple />} disabled={!!busy} onClick={() => setMode("UPLOAD")}>
                Upload for tenant
              </Button>
            )}
          </div>
        )}
      </div>

      {mode === "RETURN" && (
        <div className="space-y-2">
          <InputArea
            label={`Why the ${doc.title} can't be accepted`}
            description="The tenant sees this and uploads it again."
            rows={2}
            maxLength={RETURN_REASON_MAX}
            value={reason}
            onValueChange={setReason}
            className="w-full"
          />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => setMode(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={busy === "return"}
              disabled={reason.trim().length < 3}
              onClick={() =>
                run(
                  "return",
                  () => reviewRequiredDocumentAction(row.id, row.submittedAt ?? "", "RETURNED", reason),
                  "Sent back. The tenant was told what to upload again.",
                )
              }
            >
              Send back
            </Button>
          </div>
        </div>
      )}

      {mode === "UPLOAD" && (
        <div className="space-y-2">
          <p className="text-sm text-kumo-subtle">For a paper copy the tenant handed in. It is marked as accepted.</p>
          <FilePicker label={`Choose the ${doc.title} of ${row.shopName}`} file={file} onChange={setFile} />
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={!!busy}
              onClick={() => {
                setMode(null);
                setFile(null);
              }}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={busy === "upload"}
              disabled={!file}
              onClick={() => file && run("upload", async () => uploadForTenantAction(row.id, await uploadDocument(file)), "File saved and accepted.")}
            >
              Save file
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
