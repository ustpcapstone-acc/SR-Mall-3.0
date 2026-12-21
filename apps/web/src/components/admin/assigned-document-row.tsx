"use client";

import { useState } from "react";
import { Button, InputArea, cn } from "@cloudflare/kumo";
import { ArrowSquareOut, ArrowUUpLeft, Check, UploadSimple } from "@phosphor-icons/react";
import { toast } from "sonner";
import { reviewRequiredDocumentAction, uploadForTenantAction } from "@/app/actions/required-documents";
import { FilePicker, uploadDocument } from "@/components/documents/document-file";
import { formatPHDate } from "@/lib/ph-date";
import { requiredDocState, type RequiredDocStatus } from "@/lib/required-documents";
import { RETURN_REASON_MAX } from "@/lib/tenant-onboarding";

export type AssignedDocumentFile = {
  id: string;
  title: string;
  status: string;
  returnedReason: string | null;
  fileName: string | null;
  /** The copy the office is looking at. */
  submittedAt: string | null;
};

/** Tenant Monitoring: one required document of a tenant, to open, accept, send back or upload for them. */
export function AssignedDocumentRow({
  row,
  canManage,
  opening,
  onOpen,
  onChanged,
}: {
  row: AssignedDocumentFile;
  canManage: boolean;
  opening: boolean;
  onOpen: () => void;
  /** Loads the tenant again. */
  onChanged: () => Promise<void>;
}) {
  /** What is open under the row: the reason box, or the upload box. */
  const [mode, setMode] = useState<"RETURN" | "UPLOAD" | null>(null);
  const [reason, setReason] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const state = requiredDocState(row.status as RequiredDocStatus);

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

  return (
    <li className="space-y-3 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium text-kumo-default">{row.title}</p>
          <p className="text-sm">
            <span className={cn("font-medium", state.tone)}>{state.label}</span>
          </p>
          {row.fileName && (
            <p className="break-all text-xs text-kumo-subtle">
              {row.fileName}
              {row.submittedAt ? `, submitted ${formatPHDate(row.submittedAt)}` : ""}
            </p>
          )}
          {row.status === "RETURNED" && row.returnedReason && (
            <p className="break-words text-xs font-medium text-kumo-danger">Reason: {row.returnedReason}</p>
          )}
        </div>
        {!mode && (
          <div className="flex flex-wrap gap-2">
            {row.fileName && (
              <Button size="sm" variant="secondary" icon={<ArrowSquareOut />} loading={opening} disabled={!!busy} onClick={onOpen}>
                Open
              </Button>
            )}
            {canManage && row.status === "SUBMITTED" && (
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
            {canManage && (row.status === "SUBMITTED" || row.status === "ACCEPTED") && (
              <Button size="sm" variant="secondary" icon={<ArrowUUpLeft />} disabled={!!busy} onClick={() => setMode("RETURN")}>
                Send back
              </Button>
            )}
            {canManage && (row.status === "WAITING" || row.status === "RETURNED") && (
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
            label={`Why the ${row.title} can't be accepted`}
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
          <FilePicker label={`Choose the ${row.title}`} file={file} onChange={setFile} />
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
