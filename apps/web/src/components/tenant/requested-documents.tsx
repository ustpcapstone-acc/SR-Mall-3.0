"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Banner, Button, Dialog, Loader, cn } from "@cloudflare/kumo";
import { ArrowSquareOut, DownloadSimple, FileText, UploadSimple } from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  getMyRequiredDocumentsAction,
  openMyRequiredDocumentAction,
  submitRequiredDocumentAction,
  type MyRequiredDocument,
} from "@/app/actions/required-documents";
import { FilePicker, openInTab, uploadDocument } from "@/components/documents/document-file";
import { DialogHeader } from "@/components/leasing/shared";
import { formatPHDate } from "@/lib/ph-date";
import { fileSizeText, requiredDocState, requirementLines } from "@/lib/required-documents";
import { useAutoRefresh } from "@/lib/use-auto-refresh";

/**
 * The documents the mall office requires from this tenant: only the ones the
 * admin put on the list for incoming tenants (Admin > Documents). An edit or a delete by
 * the admin shows here on the next load or refresh.
 */
export function RequestedDocuments({
  heading = true,
  onLoaded,
}: {
  heading?: boolean;
  /** Called with the list each time it loads. */
  onLoaded?: (list: MyRequiredDocument[]) => void;
}) {
  const [list, setList] = useState<MyRequiredDocument[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [uploading, setUploading] = useState<MyRequiredDocument | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const loaded = useRef(onLoaded);
  useEffect(() => {
    loaded.current = onLoaded;
  });
  useAutoRefresh(reload, !uploading);

  useEffect(() => {
    let alive = true;
    getMyRequiredDocumentsAction()
      .then((res) => {
        if (!alive) return;
        setError(res.success ? null : res.error);
        if (res.success) {
          setList(res.data);
          loaded.current?.(res.data);
        }
      })
      .catch(() => alive && setError("Couldn't load the documents the mall office asked for."));
    return () => {
      alive = false;
    };
  }, [version]);

  const open = async (kind: "FORM" | "COPY", id: string) => {
    setOpening(kind + id);
    await openInTab(() => openMyRequiredDocumentAction(kind, id));
    setOpening(null);
  };

  if (error && !list) return <Banner variant="error" description={error} />;
  if (!list) {
    return (
      <div className="flex justify-center py-12">
        <Loader />
      </div>
    );
  }
  if (!list.length) {
    return (
      <p className="rounded-xl border border-kumo-line bg-kumo-base p-6 text-sm text-kumo-subtle">
        The mall office has not asked you for any documents. You get a notification when it does.
      </p>
    );
  }

  return (
    <section className="space-y-4">
      {heading && (
        <div>
          <h2 className="text-lg font-semibold text-kumo-default">Required documents</h2>
          <p className="text-sm text-kumo-subtle">Upload each one. The mall office checks it and tells you the result.</p>
        </div>
      )}
      <ul className="divide-y divide-kumo-line rounded-xl border border-kumo-line bg-kumo-base">
        {list.map((d) => {
          const state = requiredDocState(d.status);
          const lines = requirementLines(d.requirements);
          const again = d.status === "RETURNED";
          return (
            <li key={d.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between sm:p-5">
              <div className="flex min-w-0 gap-3">
                <FileText size={22} aria-hidden className="mt-0.5 shrink-0 text-kumo-subtle" />
                <div className="min-w-0 space-y-1">
                  <p className="break-words font-medium text-kumo-default">{d.title}</p>
                  {d.description && <p className="whitespace-pre-line break-words text-sm text-kumo-subtle">{d.description}</p>}
                  {lines.length > 0 && (
                    <ul className="list-disc space-y-0.5 break-words pl-5 text-sm text-kumo-subtle">
                      {lines.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  )}
                  <p className="text-sm">
                    <span className={cn("font-medium", state.tone)}>{state.label}</span>
                  </p>
                  {d.file && (
                    <p className="truncate text-sm text-kumo-subtle">
                      {d.file.name}, {fileSizeText(d.file.size)}
                      {d.submittedAt ? `, submitted ${formatPHDate(d.submittedAt)}` : ""}
                    </p>
                  )}
                  {again && d.returnedReason && (
                    <p className="break-words text-sm font-medium text-kumo-danger">Sent back by the mall office: {d.returnedReason}</p>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2 sm:justify-end">
                {d.form && (
                  <Button size="sm" variant="secondary" icon={<DownloadSimple />} loading={opening === `FORM${d.id}`} onClick={() => open("FORM", d.id)}>
                    Get the form
                  </Button>
                )}
                {d.file && (
                  <Button size="sm" variant="secondary" icon={<ArrowSquareOut />} loading={opening === `COPY${d.id}`} onClick={() => open("COPY", d.id)}>
                    Open
                  </Button>
                )}
                {d.status !== "ACCEPTED" && (
                  <Button size="sm" variant={!d.file || again ? "primary" : "secondary"} icon={<UploadSimple />} onClick={() => setUploading(d)}>
                    {!d.file ? "Upload" : again ? "Upload again" : "Replace"}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <Dialog.Root open={!!uploading} onOpenChange={(o) => !o && setUploading(null)}>
        <Dialog size="lg" className="max-h-[90svh] w-[calc(100vw-1.5rem)] max-w-lg overflow-y-auto p-5 sm:p-6">
          {uploading && (
            <SubmitForm
              key={uploading.id}
              doc={uploading}
              onDone={() => {
                setUploading(null);
                reload();
              }}
            />
          )}
        </Dialog>
      </Dialog.Root>
    </section>
  );
}

function SubmitForm({ doc, onDone }: { doc: MyRequiredDocument; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!file) return setError("Choose a file first.");
    setSaving(true);
    setError(null);
    try {
      const res = await submitRequiredDocumentAction(doc.id, await uploadDocument(file));
      if (!res.success) throw new Error(res.error);
      toast.success(`${doc.title} submitted. The mall office will check it.`);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <DialogHeader title={`${doc.file ? "Replace" : "Upload"} ${doc.title}`} description={doc.description || undefined} />
      {doc.returnedReason && (
        <p className="break-words rounded-lg border border-kumo-danger/40 bg-kumo-danger/5 p-3 text-sm text-kumo-danger">
          The mall office said: {doc.returnedReason}
        </p>
      )}
      <FilePicker
        label={`Choose a file for ${doc.title}`}
        file={file}
        onChange={(f) => {
          setFile(f);
          setError(null);
        }}
      />
      {error && (
        <p role="alert" className="text-sm text-kumo-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Dialog.Close render={(props) => <Button {...props} variant="secondary">Cancel</Button>} />
        <Button variant="primary" loading={saving} onClick={save}>
          Submit
        </Button>
      </div>
    </div>
  );
}
