"use client";

import { useRef, useState } from "react";
import { Button, Checkbox, Input, InputArea } from "@cloudflare/kumo";
import { toast } from "sonner";
import { saveRequiredDocumentAction, type TenantOption } from "@/app/actions/required-documents";
import { AdminDialog, SearchField } from "@/components/admin/page-kit";
import { FilePicker, uploadDocument } from "@/components/documents/document-file";
import { toPHDateInput } from "@/lib/ph-date";
import { DESCRIPTION_MAX, REQUIREMENTS_MAX, TITLE_MAX, type StoredDocument } from "@/lib/required-documents";
import { systemNow } from "@/lib/clock";

export type DocumentDraft = {
  /** Empty for a new document. */
  id?: string;
  title: string;
  description: string;
  requirements: string;
  dueOn: string;
  tenantIds: string[];
  /** The form already on file. */
  file: { name: string; size: number } | null;
  /** Tenants who already sent a file: they stay on the list. */
  locked: string[];
  /** Who it is assigned to now (some may no longer be active tenants). */
  assigned?: TenantOption[];
};

/** Add or edit one required document, and choose the tenants who must send it. */
export function DocumentForm({
  draft,
  tenants,
  onClose,
  onSaved,
}: {
  draft: DocumentDraft;
  tenants: TenantOption[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState(draft);
  const [file, setFile] = useState<File | null>(null);
  const [removeFile, setRemoveFile] = useState(false);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Kept when saving fails, so trying again does not upload the form twice. */
  const sent = useRef<{ file: File; saved: StoredDocument } | null>(null);
  const set = (patch: Partial<DocumentDraft>) => setForm((f) => ({ ...f, ...patch }));

  const known = new Set(tenants.map((t) => t.id));
  const everyone = [...tenants, ...(draft.assigned ?? []).filter((t) => !known.has(t.id))];
  const q = query.trim().toLowerCase();
  const listed = everyone.filter((t) => !q || t.shopName.toLowerCase().includes(q) || t.ownerName.toLowerCase().includes(q));
  const chosen = new Set(form.tenantIds);
  const locked = new Set(draft.locked);
  const allListed = listed.length > 0 && listed.every((t) => chosen.has(t.id));

  const choose = (ids: string[], on: boolean) => {
    const next = new Set(chosen);
    for (const id of ids) {
      if (on) next.add(id);
      else if (!locked.has(id)) next.delete(id);
    }
    set({ tenantIds: [...next] });
  };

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
        dueOn: form.dueOn,
        tenantIds: form.tenantIds,
        file: uploaded,
        removeFile: removeFile && !uploaded,
      });
      if (!res.success) throw new Error(res.error);
      const newOnes = form.tenantIds.filter((id) => !draft.tenantIds.includes(id)).length;
      toast.success(
        `${form.title.trim()} saved.${newOnes ? ` ${newOnes} tenant${newOnes === 1 ? " was" : "s were"} told.` : ""}`,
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
      description="Tenants you choose see it on their Documents page and get a notification."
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
        <div className="grid items-start gap-4 sm:grid-cols-[minmax(0,1fr)_12rem]">
          <Input
            label="Title"
            required
            maxLength={TITLE_MAX}
            placeholder="Business Permit"
            value={form.title}
            onChange={(e) => set({ title: e.target.value })}
            className="w-full"
          />
          <Input
            label="Deadline"
            type="date"
            min={toPHDateInput(systemNow())}
            value={form.dueOn}
            onChange={(e) => set({ dueOn: e.target.value })}
            description="Leave empty for no deadline."
            className="w-full"
          />
        </div>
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

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-kumo-default">Tenants who must submit it ({chosen.size} chosen)</legend>
          <div className="flex flex-wrap items-center gap-2">
            <SearchField value={query} onChange={setQuery} placeholder="Search tenant" />
            <Button size="sm" variant="secondary" disabled={!listed.length} onClick={() => choose(listed.map((t) => t.id), !allListed)}>
              {allListed ? "Clear" : "Choose"} all{q ? " found" : ""}
            </Button>
          </div>
          <ul className="max-h-60 divide-y divide-kumo-line overflow-y-auto rounded-lg border border-kumo-line">
            {listed.map((t) => (
              <li key={t.id} className="px-4 py-2.5">
                <Checkbox
                  label={
                    <span className="block min-w-0 break-words">
                      {t.shopName}
                      <span className="block text-sm font-normal text-kumo-subtle">
                        {locked.has(t.id) ? `${t.ownerName}, already sent a file` : t.ownerName}
                      </span>
                    </span>
                  }
                  checked={chosen.has(t.id)}
                  disabled={locked.has(t.id)}
                  onCheckedChange={(v) => choose([t.id], v === true)}
                />
              </li>
            ))}
            {!listed.length && (
              <li className="px-4 py-6 text-center text-sm text-kumo-subtle">{q ? "No tenants match." : "There are no tenants yet."}</li>
            )}
          </ul>
        </fieldset>

        {error && (
          <p role="alert" className="text-sm text-kumo-danger">
            {error}
          </p>
        )}
      </div>
    </AdminDialog>
  );
}
