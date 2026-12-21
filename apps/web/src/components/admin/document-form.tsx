"use client";

import { useRef, useState } from "react";
import { Button, Input, InputArea } from "@cloudflare/kumo";
import { toast } from "sonner";
import { saveRequiredDocumentAction } from "@/app/actions/required-documents";
import { AdminDialog } from "@/components/admin/page-kit";
import { FilePicker, uploadDocument } from "@/components/documents/document-file";
import { DESCRIPTION_MAX, REQUIREMENTS_MAX, TITLE_MAX, type StoredDocument } from "@/lib/required-documents";

export type DocumentDraft = {
  /** Empty for a new document. */
  id?: string;
  title: string;
  description: string;
  requirements: string;
  /** The form already on file. */
  file: { name: string; size: number } | null;
};

/** Add or edit one document every incoming tenant must submit. */
export function DocumentForm({
  draft,
  onClose,
  onSaved,
}: {
  draft: DocumentDraft;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState(draft);
  const [file, setFile] = useState<File | null>(null);
  const [removeFile, setRemoveFile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Kept when saving fails, so trying again does not upload the form twice. */
  const sent = useRef<{ file: File; saved: StoredDocument } | null>(null);
  const set = (patch: Partial<DocumentDraft>) => setForm((f) => ({ ...f, ...patch }));

  const save = async () => {
    if (form.title.trim().length < 2) return setError("Enter the document title.");
    setSaving(true);
    setError(null);
    try {
      if (file && sent.current?.file !== file) sent.current = { file, saved: await uploadDocument(file) };
      const uploaded = file ? sent.current?.saved : undefined;
      const res = await saveRequiredDocumentAction({
        id: form.id,
        title: form.title,
        description: form.description,
        requirements: form.requirements,
        file: uploaded,
        removeFile: removeFile && !uploaded,
      });
      if (!res.success) throw new Error(res.error);
      toast.success(
        `${form.title.trim()} saved.${res.told ? ` ${res.told} incoming tenant${res.told === 1 ? " was" : "s were"} told.` : ""}`,
      );
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the document. Please try again.");
      setSaving(false);
    }
  };

  return (
    <AdminDialog
      open
      onClose={() => !saving && onClose()}
      size="lg"
      title={draft.id ? "Edit document" : "Add document"}
      description="Every incoming tenant must submit it before you can verify their account. Verified shops are not asked."
      footer={
        <>
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={save}>
            Save document
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Input
          label="Title"
          required
          maxLength={TITLE_MAX}
          placeholder="Business Permit"
          value={form.title}
          onChange={(e) => set({ title: e.target.value })}
          className="w-full"
        />
        <InputArea
          label="Description"
          rows={2}
          maxLength={DESCRIPTION_MAX}
          placeholder="What this document is"
          value={form.description}
          onValueChange={(v) => set({ description: v })}
          className="w-full"
        />
        <InputArea
          label="Requirements"
          description="One per line. Tenants see them as a list."
          rows={4}
          maxLength={REQUIREMENTS_MAX}
          placeholder={"Valid for the current year\nClear copy of the whole page"}
          value={form.requirements}
          onValueChange={(v) => set({ requirements: v })}
          className="w-full"
        />
        <div className="space-y-2">
          <div>
            <p className="text-sm font-medium text-kumo-default">Attached form (optional)</p>
            <p className="text-sm text-kumo-subtle">A blank form or a copy tenants need to fill in or sign.</p>
          </div>
          <FilePicker
            label="Choose a form to attach"
            file={file}
            current={removeFile ? null : draft.file?.name}
            onChange={(f) => {
              setFile(f);
              setRemoveFile(false);
            }}
            onRemove={() => {
              setFile(null);
              setRemoveFile(!!draft.file);
            }}
          />
        </div>

        {error && (
          <p role="alert" className="text-sm text-kumo-danger">
            {error}
          </p>
        )}
      </div>
    </AdminDialog>
  );
}
