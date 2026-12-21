"use client";

/**
 * Files a tenant sent before the admin managed the required documents, folded
 * away under them: Open, Replace, and a note when the office sent one back or
 * the business permit is running out. Not requirements. Nothing shows when
 * there are none.
 */
import { systemNow } from "@/lib/clock";
import { useCallback, useEffect, useRef, useState } from "react";
import { Banner, Button, Dialog, Input, cn } from "@cloudflare/kumo";
import { ArrowSquareOut, FileText, UploadSimple } from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  getMyDocumentsAction,
  openMyDocumentAction,
  saveMyDocumentAction,
  type MyDocument,
} from "@/app/actions/tenant-documents";
import { DialogHeader } from "@/components/leasing/shared";
import { formatPHDate, toPHDateInput } from "@/lib/ph-date";
import { DOC_MAX_BYTES, DOC_TYPES, TENANT_DOC_FOLDER, permitText, type TenantDocument } from "@/lib/tenant-onboarding";

export type DocumentsData = Extract<Awaited<ReturnType<typeof getMyDocumentsAction>>, { success: true }>["data"];

const ymdText = (ymd: string) => formatPHDate(`${ymd}T00:00:00+08:00`);
const sizeText = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export function DocumentChecklist() {
  const [data, setData] = useState<DocumentsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [uploading, setUploading] = useState<MyDocument | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let alive = true;
    getMyDocumentsAction().then((res) => {
      if (!alive) return;
      if (res.success) {
        setError(null);
        setData(res.data);
      } else setError(res.error);
    });
    return () => {
      alive = false;
    };
  }, [version]);

  const open = async (type: string) => {
    // Open the tab first so the browser doesn't block it, then point it at the file.
    const tab = window.open("", "_blank");
    setOpening(type);
    const res = await openMyDocumentAction(type);
    setOpening(null);
    if (!res.success) {
      tab?.close();
      return void toast.error(res.error);
    }
    if (tab) {
      tab.opener = null;
      tab.location.href = res.url;
    } else window.location.assign(res.url);
  };

  const check = data?.filesCheck;
  const permitNote = check ? permitText(check.permitState, check.permitDays, check.expiresOn, ymdText) : null;
  const notes = check
    ? [
        check.returned.length ? `The mall office sent back your ${check.returned.join(", ")}. Upload ${check.returned.length === 1 ? "it" : "them"} again.` : "",
        permitNote ? `${permitNote}. Upload the renewed permit when you have it.` : "",
      ].filter(Boolean)
    : [];

  if (error) return <Banner variant="error" description={error} />;
  if (!data?.list.length) return null;

  return (
    // Open by itself when a file was sent back or the permit is running out.
    <details open={notes.length > 0} className="space-y-4">
      <summary className="cursor-pointer font-medium text-kumo-default">Files you sent earlier</summary>
      <p className="text-sm text-kumo-subtle">The mall office keeps these. They are not part of the list above.</p>
      {notes.length > 0 && (
        <Banner
          variant={check!.returned.length || check!.permitState === "EXPIRED" ? "error" : "default"}
          description={notes.join(" ")}
        />
      )}
      <ul className="divide-y divide-kumo-line rounded-xl border border-kumo-line bg-kumo-base">
        {data.list.map((d) => {
          const isPermit = d.type === "BUSINESS_PERMIT";
          const permitLine =
            isPermit
              ? d.file.expiresOn
                ? check?.permitState === "EXPIRED"
                  ? { text: `Expired on ${ymdText(d.file.expiresOn)}`, tone: "text-kumo-danger" }
                  : check?.permitState === "SOON"
                    ? { text: `Expires ${ymdText(d.file.expiresOn)}`, tone: "text-kumo-warning" }
                    : { text: `Valid until ${ymdText(d.file.expiresOn)}`, tone: "text-kumo-subtle" }
                : { text: "No expiry date. Upload it again with the date.", tone: "text-kumo-warning" }
              : null;
          const sentBack = d.file.returnedReason;
          return (
            <li key={d.type} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
              <div className="flex min-w-0 gap-3">
                <FileText size={22} aria-hidden className="mt-0.5 shrink-0 text-kumo-subtle" />
                <div className="min-w-0">
                  <p className="font-medium text-kumo-default">{d.label}</p>
                  <p className="truncate text-sm text-kumo-subtle">
                    {d.file.name}, {sizeText(d.file.size)}
                    {d.file.uploadedAt ? `, uploaded ${formatPHDate(d.file.uploadedAt)}` : ""}
                  </p>
                  {sentBack && <p className="text-sm font-medium text-kumo-danger">Sent back by the mall office: {sentBack}</p>}
                  {!sentBack && permitLine && <p className={cn("text-sm font-medium", permitLine.tone)}>{permitLine.text}</p>}
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button size="sm" variant="secondary" icon={<ArrowSquareOut />} loading={opening === d.type} onClick={() => open(d.type)}>
                  Open
                </Button>
                <Button size="sm" variant={sentBack ? "primary" : "secondary"} icon={<UploadSimple />} onClick={() => setUploading(d)}>
                  {sentBack ? "Upload again" : "Replace"}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      <Dialog.Root open={!!uploading} onOpenChange={(o) => !o && setUploading(null)}>
        <Dialog size="lg" className="w-[calc(100vw-1.5rem)] max-w-lg p-5 sm:p-6">
          {uploading && (
            <UploadForm
              key={uploading.type}
              doc={uploading}
              onDone={() => {
                setUploading(null);
                reload();
              }}
            />
          )}
        </Dialog>
      </Dialog.Root>
    </details>
  );
}

function UploadForm({ doc, onDone }: { doc: MyDocument; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [expiresOn, setExpiresOn] = useState(doc.file.expiresOn ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isPermit = doc.type === "BUSINESS_PERMIT";
  const today = toPHDateInput(systemNow());

  const pick = (f: File | null) => {
    setError(null);
    if (!f) return;
    if (!DOC_TYPES.includes(f.type)) return setError("Please choose a PDF, JPG or PNG file.");
    if (f.size > DOC_MAX_BYTES) return setError("The file must be 10 MB or smaller.");
    setFile(f);
  };

  const save = async () => {
    if (!file) return setError("Choose a file first.");
    if (isPermit && !expiresOn) return setError("Enter the date the permit expires.");
    setSaving(true);
    setError(null);
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("folder", TENANT_DOC_FOLDER);
      const res = await fetch("/api/upload", { method: "POST", body });
      const up = await res.json();
      if (!res.ok || !up.url) throw new Error(up.error || "Upload failed. Please try again.");
      const saved = await saveMyDocumentAction({
        type: doc.type,
        name: file.name,
        url: up.url,
        key: up.key,
        mime: file.type,
        size: file.size,
        ...(isPermit ? { expiresOn } : {}),
      } as TenantDocument);
      if (!saved.success) throw new Error(saved.error);
      toast.success(`${doc.label} saved. The mall office has been told.`);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <DialogHeader title={`Replace ${doc.label}`} />
      {doc.file.returnedReason && (
        <p className="rounded-lg border border-kumo-danger/40 bg-kumo-danger/5 p-3 text-sm text-kumo-danger">
          The mall office said: {doc.file.returnedReason}
        </p>
      )}
      <input
        ref={input}
        type="file"
        accept={DOC_TYPES.join(",")}
        className="sr-only"
        aria-label={`Choose a file for ${doc.label}`}
        onChange={(e) => pick(e.target.files?.[0] ?? null)}
      />
      <div className="flex items-center gap-3 rounded-lg border border-dashed border-kumo-line p-3">
        <FileText size={20} aria-hidden className="shrink-0 text-kumo-subtle" />
        <p className="min-w-0 flex-1 truncate text-sm text-kumo-default">{file ? `${file.name}, ${sizeText(file.size)}` : "PDF, JPG or PNG, up to 10 MB"}</p>
        <Button size="sm" variant="secondary" onClick={() => input.current?.click()}>
          {file ? "Change" : "Choose file"}
        </Button>
      </div>
      {isPermit && (
        <Input
          label="Valid until"
          type="date"
          min={today}
          value={expiresOn}
          onChange={(e) => setExpiresOn(e.target.value)}
          description="The last day shown on the permit. We'll remind you before it ends."
          className="w-full"
        />
      )}
      {error && <p className="text-sm text-kumo-danger">{error}</p>}
      <div className="flex justify-end gap-2">
        <Dialog.Close render={(props) => <Button {...props} variant="secondary">Cancel</Button>} />
        <Button variant="primary" loading={saving} onClick={save}>
          Save
        </Button>
      </div>
    </div>
  );
}
