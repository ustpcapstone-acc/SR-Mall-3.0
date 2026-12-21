"use client";

/** Choosing, uploading and opening files, shared by the admin Documents page and the tenant's. */
import { useRef, useState } from "react";
import { Button } from "@cloudflare/kumo";
import { FileText } from "@phosphor-icons/react";
import { toast } from "sonner";
import { DOC_TYPES, TENANT_DOC_FOLDER } from "@/lib/tenant-onboarding";
import { fileProblem, fileSizeText, type StoredDocument } from "@/lib/required-documents";

/** Uploads a file to the private document store. Throws a message for the user. */
export async function uploadDocument(file: File): Promise<StoredDocument> {
  const body = new FormData();
  body.append("file", file);
  body.append("folder", TENANT_DOC_FOLDER);
  const res = await fetch("/api/upload", { method: "POST", body });
  const up = await res.json().catch(() => ({}));
  if (!res.ok || !up.url) throw new Error(up.error || "Upload failed. Please try again.");
  return { name: file.name, url: up.url, key: up.key, mime: file.type, size: file.size };
}

/** Opens a private file in a new tab, by a link the server makes for it. */
export async function openInTab(getLink: () => Promise<{ success: true; url: string } | { success: false; error: string }>) {
  // Open the tab first so the browser doesn't block it, then point it at the file.
  const tab = window.open("", "_blank");
  try {
    const res = await getLink();
    if (!res.success) throw new Error(res.error);
    if (tab) {
      tab.opener = null;
      tab.location.href = res.url;
    } else window.location.assign(res.url);
  } catch (e) {
    tab?.close();
    toast.error(e instanceof Error ? e.message : "Couldn't open the file.");
  }
}

/** One "Choose file" row. `current` is the name of the file already saved. */
export function FilePicker({
  label,
  file,
  current,
  onChange,
  onRemove,
}: {
  label: string;
  file: File | null;
  current?: string | null;
  onChange: (file: File) => void;
  onRemove?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const pick = (f: File | undefined) => {
    if (!f) return;
    const why = fileProblem(f);
    setProblem(why);
    if (!why) onChange(f);
  };

  return (
    <div className="space-y-2">
      <input
        ref={input}
        type="file"
        accept={DOC_TYPES.join(",")}
        className="sr-only"
        aria-label={label}
        onChange={(e) => {
          pick(e.target.files?.[0]);
          // Lets the same file be chosen again after it was removed.
          e.target.value = "";
        }}
      />
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-kumo-line p-3">
        <FileText size={20} aria-hidden className="shrink-0 text-kumo-subtle" />
        <p className="min-w-0 flex-1 truncate text-sm text-kumo-default">
          {file ? `${file.name}, ${fileSizeText(file.size)}` : (current ?? "PDF, JPG or PNG, up to 10 MB")}
        </p>
        <div className="flex shrink-0 gap-2">
          {onRemove && (file || current) && (
            <Button size="sm" variant="ghost" onClick={onRemove}>
              Remove
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={() => input.current?.click()}>
            {file || current ? "Change" : "Choose file"}
          </Button>
        </div>
      </div>
      {problem && (
        <p role="alert" className="text-sm text-kumo-danger">
          {problem}
        </p>
      )}
    </div>
  );
}
