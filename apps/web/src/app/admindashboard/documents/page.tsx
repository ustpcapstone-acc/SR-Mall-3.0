"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Loader } from "@cloudflare/kumo";
import { FileText, Plus } from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  deleteRequiredDocumentAction,
  getRequiredDocumentsAction,
  type AdminRequiredDocument,
} from "@/app/actions/required-documents";
import { AdminDialog, AdminPage, EmptyNote, Pager, Panel, SearchField } from "@/components/admin/page-kit";
import { DocumentDetails } from "@/components/admin/document-details";
import { DocumentForm, type DocumentDraft } from "@/components/admin/document-form";
import { PAGE_SIZE } from "@/lib/paging";
import { RECOMMENDED_DOCUMENTS } from "@/lib/required-documents";
import { useAutoRefresh } from "@/lib/use-auto-refresh";

/** The documents incoming tenants must submit: add, edit and delete. Their files are checked in Tenant Monitoring. */
export default function AdminDocumentsPage() {
  const [data, setData] = useState<AdminRequiredDocument[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<DocumentDraft | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<AdminRequiredDocument | null>(null);
  const [busy, setBusy] = useState(false);

  /** `quiet` (the auto refresh) keeps what is on screen if it fails. */
  const load = useCallback(async (quiet = false) => {
    try {
      const res = await getRequiredDocumentsAction();
      if (res.success) {
        setData(res.data);
        setError(null);
      } else if (!quiet) setError(res.error);
    } catch {
      if (!quiet) setError("Couldn't load the documents.");
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  useAutoRefresh(() => load(true));

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data ?? []).filter((d) => !q || d.title.toLowerCase().includes(q) || d.description.toLowerCase().includes(q));
  }, [data, query]);
  const current = Math.min(page, Math.max(1, Math.ceil(shown.length / PAGE_SIZE)));

  const opened = data?.find((d) => d.id === openId) ?? null;
  const added = new Set((data ?? []).map((d) => d.title.trim().toLowerCase()));
  const blank: DocumentDraft = { title: "", description: "", requirements: "", file: null };
  const edit = (doc: AdminRequiredDocument) =>
    setDraft({
      id: doc.id,
      title: doc.title,
      description: doc.description,
      requirements: doc.requirements,
      file: doc.file,
    });

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    const res = await deleteRequiredDocumentAction(deleting.id).catch(() => ({ success: false as const, error: "Couldn't delete the document." }));
    setBusy(false);
    if (!res.success) return void toast.error(res.error);
    toast.success(`${deleting.title} deleted`);
    setDeleting(null);
    void load(true);
  };
  const deletingFiles = deleting?.submitted ?? 0;

  return (
    <AdminPage
      title="Documents"
      description="You decide which documents an incoming tenant must submit before you verify their account. Each one you add goes to every incoming tenant."
      actions={
        <Button variant="primary" icon={<Plus />} disabled={!data} onClick={() => setDraft(blank)}>
          Add document
        </Button>
      }
    >
      <Panel
        flush
        title="Required documents"
        description={data ? `${shown.length} shown` : error ? undefined : "Loading..."}
        actions={
          <SearchField
            value={query}
            onChange={(v) => {
              setQuery(v);
              setPage(1);
            }}
            placeholder="Search document"
          />
        }
      >
        {!data ? (
          error ? (
            <EmptyNote
              title="Couldn't load the documents"
              action={
                <Button variant="primary" onClick={() => load()}>
                  Try again
                </Button>
              }
            >
              {error}
            </EmptyNote>
          ) : (
            <div className="flex justify-center py-20">
              <Loader />
            </div>
          )
        ) : data.length === 0 ? (
          <EmptyNote title="No documents yet">Incoming tenants have nothing to submit until you add one. Start from an example below, or add your own.</EmptyNote>
        ) : shown.length === 0 ? (
          <EmptyNote
            title="No documents match"
            action={
              <Button variant="secondary" onClick={() => setQuery("")}>
                Clear search
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-kumo-line">
            {shown.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map((doc) => (
              <li key={doc.id} className="flex flex-col gap-3 p-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex min-w-0 gap-3">
                  <FileText size={22} aria-hidden className="mt-0.5 shrink-0 text-kumo-subtle" />
                  <div className="min-w-0">
                    <p className="break-words font-medium text-kumo-default">{doc.title}</p>
                    {doc.description && <p className="line-clamp-2 break-words text-sm text-kumo-subtle">{doc.description}</p>}
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button size="sm" variant="secondary" aria-label={`View ${doc.title}`} onClick={() => setOpenId(doc.id)}>
                    View
                  </Button>
                  <Button size="sm" variant="secondary" aria-label={`Edit ${doc.title}`} onClick={() => edit(doc)}>
                    Edit
                  </Button>
                  <Button size="sm" variant="secondary-destructive" aria-label={`Delete ${doc.title}`} onClick={() => setDeleting(doc)}>
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {data && shown.length > PAGE_SIZE && <Pager page={current} total={shown.length} onChange={setPage} />}
      </Panel>

      <Panel title="Recommended documents" description="Only examples. Tenants don't see these. Add one, then change the text to fit the mall.">
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {RECOMMENDED_DOCUMENTS.map((r) => (
            <li key={r.title} className="flex flex-col justify-between gap-3 rounded-lg border border-kumo-line p-4">
              <div>
                <p className="text-sm font-medium text-kumo-default">{r.title}</p>
                <p className="mt-0.5 text-sm text-kumo-subtle">{r.description}</p>
              </div>
              <div className="flex items-center gap-3">
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Plus />}
                  disabled={!data}
                  aria-label={`Add ${r.title}`}
                  onClick={() => setDraft({ ...blank, title: r.title, description: r.description, requirements: r.requirements.join("\n") })}
                >
                  Add
                </Button>
                {added.has(r.title.toLowerCase()) && <span className="text-sm text-kumo-success">Already added</span>}
              </div>
            </li>
          ))}
        </ul>
      </Panel>

      {draft && data && (
        <DocumentForm
          draft={draft}
          onClose={() => setDraft(null)}
          onSaved={() => {
            setDraft(null);
            void load(true);
          }}
        />
      )}
      {opened && <DocumentDetails doc={opened} onClose={() => setOpenId(null)} />}

      <AdminDialog
        open={!!deleting}
        onClose={() => !busy && setDeleting(null)}
        size="sm"
        title={`Delete ${deleting?.title ?? "this document"}?`}
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant="destructive" loading={busy} onClick={remove}>
              Delete document
            </Button>
          </>
        }
      >
        <p className="text-sm text-kumo-default">
          Tenants will no longer see it.{" "}
          {deletingFiles > 0 && (
            <strong>
              The {deletingFiles === 1 ? "file a tenant" : `${deletingFiles} files tenants`} submitted will be deleted too.{" "}
            </strong>
          )}
          This can&apos;t be undone.
        </p>
      </AdminDialog>
    </AdminPage>
  );
}
