"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Loader, Select, cn } from "@cloudflare/kumo";
import { FileText, Plus } from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  deleteRequiredDocumentAction,
  getRequiredDocumentsAction,
  type AdminRequiredDocument,
  type TenantOption,
} from "@/app/actions/required-documents";
import { AdminDialog, AdminPage, EmptyNote, Pager, Panel, SearchField, Stat, StatRow } from "@/components/admin/page-kit";
import { DocumentDetails } from "@/components/admin/document-details";
import { DocumentForm, type DocumentDraft } from "@/components/admin/document-form";
import { formatPHDate, toPHDateInput } from "@/lib/ph-date";
import { PAGE_SIZE } from "@/lib/paging";
import { RECOMMENDED_DOCUMENTS, requiredDocState } from "@/lib/required-documents";
import { useAutoRefresh } from "@/lib/use-auto-refresh";
import { systemNow } from "@/lib/clock";

const ymdText = (ymd: string) => formatPHDate(`${ymd}T00:00:00+08:00`);

const FILTERS = {
  ALL: "All documents",
  CHECK: "Waiting for a check",
  MISSING: "Not submitted yet",
  OVERDUE: "Overdue",
  DONE: "All accepted",
} as const;
type Filter = keyof typeof FILTERS;

/** How many tenants are in each state for one document. */
function countsOf(doc: AdminRequiredDocument, today: string) {
  const c = { check: 0, missing: 0, overdue: 0, accepted: 0, total: doc.tenants.length };
  for (const t of doc.tenants) {
    if (t.status === "ACCEPTED") c.accepted++;
    else if (t.status === "SUBMITTED") c.check++;
    else {
      c.missing++;
      if (requiredDocState(t.status, doc.dueOn, today).late) c.overdue++;
    }
  }
  return c;
}

/** The documents the mall office asks tenants for: add, assign, check and delete. */
export default function AdminDocumentsPage() {
  const [data, setData] = useState<{ list: AdminRequiredDocument[]; tenants: TenantOption[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");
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

  const today = toPHDateInput(systemNow());
  const rows = useMemo(() => (data?.list ?? []).map((doc) => ({ doc, counts: countsOf(doc, today) })), [data, today]);
  const sum = (key: "check" | "missing" | "overdue") => rows.reduce((n, r) => n + r.counts[key], 0);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(({ doc, counts }) => {
      if (filter === "CHECK" && !counts.check) return false;
      if (filter === "MISSING" && !counts.missing) return false;
      if (filter === "OVERDUE" && !counts.overdue) return false;
      if (filter === "DONE" && (!counts.total || counts.accepted < counts.total)) return false;
      return !q || [doc.title, ...doc.tenants.flatMap((t) => [t.shopName, t.ownerName])].some((s) => s.toLowerCase().includes(q));
    });
  }, [rows, query, filter]);
  const current = Math.min(page, Math.max(1, Math.ceil(shown.length / PAGE_SIZE)));
  const pick = (next: Filter) => {
    setFilter(next);
    setPage(1);
  };

  const opened = data?.list.find((d) => d.id === openId) ?? null;
  const added = new Set((data?.list ?? []).map((d) => d.title.trim().toLowerCase()));
  const blank: DocumentDraft = { title: "", description: "", requirements: "", dueOn: "", tenantIds: [], file: null, locked: [] };
  const edit = (doc: AdminRequiredDocument) =>
    setDraft({
      id: doc.id,
      title: doc.title,
      description: doc.description,
      requirements: doc.requirements,
      dueOn: doc.dueOn ?? "",
      tenantIds: doc.tenants.map((t) => t.tenantId),
      file: doc.file,
      // They already sent a file, so they can't be taken off the list.
      locked: doc.tenants.filter((t) => t.submittedAt).map((t) => t.tenantId),
      assigned: doc.tenants.map((t) => ({ id: t.tenantId, shopName: t.shopName, ownerName: t.ownerName })),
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
  const deletingFiles = deleting?.tenants.filter((t) => t.file).length ?? 0;

  return (
    <AdminPage
      title="Documents"
      description="Ask tenants for the documents the mall needs, set a deadline, and check what they send."
      actions={
        <Button variant="primary" icon={<Plus />} disabled={!data} onClick={() => setDraft(blank)}>
          Add document
        </Button>
      }
    >
      <StatRow>
        <Stat label="Documents" value={data ? rows.length : "-"} active={filter === "ALL"} onClick={() => pick("ALL")} />
        <Stat
          label="Waiting for a check"
          value={data ? sum("check") : "-"}
          tone={sum("check") ? "warning" : "default"}
          active={filter === "CHECK"}
          onClick={() => pick("CHECK")}
        />
        <Stat label="Not submitted yet" value={data ? sum("missing") : "-"} active={filter === "MISSING"} onClick={() => pick("MISSING")} />
        <Stat
          label="Overdue"
          value={data ? sum("overdue") : "-"}
          tone={sum("overdue") ? "danger" : "default"}
          active={filter === "OVERDUE"}
          onClick={() => pick("OVERDUE")}
        />
      </StatRow>

      <Panel
        flush
        title="Required documents"
        description={data ? `${shown.length} shown` : error ? undefined : "Loading..."}
        actions={
          <>
            <SearchField
              value={query}
              onChange={(v) => {
                setQuery(v);
                setPage(1);
              }}
              placeholder="Search document or tenant"
            />
            <Select
              aria-label="Show"
              value={filter}
              items={FILTERS}
              onValueChange={(v) => v && pick(v as Filter)}
              className="w-full sm:w-52"
            >
              {Object.entries(FILTERS).map(([value, label]) => (
                <Select.Option key={value} value={value}>
                  {label}
                </Select.Option>
              ))}
            </Select>
          </>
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
        ) : rows.length === 0 ? (
          <EmptyNote title="No documents yet">Choose one from the recommended documents below, or add your own.</EmptyNote>
        ) : shown.length === 0 ? (
          <EmptyNote
            title="No documents match"
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setQuery("");
                  pick("ALL");
                }}
              >
                Clear search and filter
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-kumo-line">
            {shown.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map(({ doc, counts }) => (
              <li key={doc.id} className="flex flex-col gap-3 p-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex min-w-0 gap-3">
                  <FileText size={22} aria-hidden className="mt-0.5 shrink-0 text-kumo-subtle" />
                  <div className="min-w-0">
                    <p className="break-words font-medium text-kumo-default">{doc.title}</p>
                    {doc.description && <p className="line-clamp-2 break-words text-sm text-kumo-subtle">{doc.description}</p>}
                    <p className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-kumo-subtle">
                      <span className={cn(counts.overdue > 0 && "font-medium text-kumo-danger")}>
                        {doc.dueOn ? `Due ${ymdText(doc.dueOn)}` : "No deadline"}
                      </span>
                      <span>{counts.total ? `${counts.accepted} of ${counts.total} accepted` : "Not assigned yet"}</span>
                      {counts.check > 0 && <span className="font-medium text-kumo-warning">{counts.check} to check</span>}
                      {counts.overdue > 0 && <span className="font-medium text-kumo-danger">{counts.overdue} overdue</span>}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button size="sm" variant={counts.check ? "primary" : "secondary"} onClick={() => setOpenId(doc.id)}>
                    {counts.check ? "Check files" : "View"}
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

      <Panel title="Recommended documents" description="Common documents malls ask for. Add one, then change the text and choose the tenants.">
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
          tenants={data.tenants}
          onClose={() => setDraft(null)}
          onSaved={() => {
            setDraft(null);
            void load(true);
          }}
        />
      )}
      {opened && <DocumentDetails doc={opened} onClose={() => setOpenId(null)} onChanged={() => load(true)} />}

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
