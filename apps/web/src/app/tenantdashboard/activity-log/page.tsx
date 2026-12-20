"use client";

import { useState } from "react";
import { Banner, Button, Input, Loader, Select, cn } from "@cloudflare/kumo";
import { AdminPage, EmptyNote, Pager, Panel, SearchField } from "@/components/admin/page-kit";
import { getSpaceLogAction } from "@/app/actions/space-log";
import { SPACE_LOG_SECTIONS } from "@/lib/space-log";
import { formatPHDateTime } from "@/lib/ph-date";
import { useDebounced, usePageFor, useServerData } from "@/lib/use-server-page";

const NONE = { search: "", actorId: "", section: "", from: "", to: "" };

function Choice({
  label,
  value,
  all,
  items,
  onChange,
}: {
  label: string;
  value: string;
  /** What choosing nothing is called. */
  all: string;
  items: Record<string, string>;
  onChange: (value: string) => void;
}) {
  const options: Record<string, string> = { ALL: all, ...items };
  return (
    <Select
      label={label}
      value={value || "ALL"}
      items={options}
      onValueChange={(v) => onChange(!v || v === "ALL" ? "" : (v as string))}
      className="w-52"
    >
      {Object.entries(options).map(([key, text]) => (
        <Select.Option key={key} value={key}>
          {text}
        </Select.Option>
      ))}
    </Select>
  );
}

/** Who in this space's store did what. For the store owner; nothing can be edited. */
export default function SpaceActivityLogPage() {
  const [filter, setFilter] = useState(NONE);
  const [open, setOpen] = useState<string | null>(null);
  const set = (change: Partial<typeof NONE>) => setFilter((f) => ({ ...f, ...change }));

  const query = { ...filter, search: useDebounced(filter.search.trim()) };
  const [page, setPage] = usePageFor(JSON.stringify(query));
  const { data, error, loading, reload } = useServerData({ ...query, page }, getSpaceLogAction, null, { live: true });

  return (
    <AdminPage
      title="Activity Log"
      description={`${data ? `Unit ${data.unitId}. ` : ""}What you and your staff did in this space, and when. Entries can't be changed or removed.`}
    >
      {error && !data ? (
        <Banner variant="error" description={error} />
      ) : (
        <Panel flush>
          <div className="space-y-3 border-b border-kumo-line p-4 sm:px-5">
            <SearchField
              value={filter.search}
              onChange={(search) => set({ search })}
              placeholder="Search what happened or who did it"
              className="sm:w-96"
            />
            <div className="flex flex-wrap items-end gap-3">
              <Choice
                label="Who"
                value={filter.actorId}
                all="Everyone"
                items={Object.fromEntries((data?.people ?? []).map((p) => [p.id, p.name]))}
                onChange={(actorId) => set({ actorId })}
              />
              <Choice label="Section" value={filter.section} all="All sections" items={SPACE_LOG_SECTIONS} onChange={(section) => set({ section })} />
              <Input label="From" type="date" value={filter.from} max={filter.to || undefined} onChange={(e) => set({ from: e.target.value })} className="w-44" />
              <Input label="To" type="date" value={filter.to} min={filter.from || undefined} onChange={(e) => set({ to: e.target.value })} className="w-44" />
              {Object.values(filter).some(Boolean) && (
                <Button variant="ghost" onClick={() => setFilter(NONE)}>
                  Clear filters
                </Button>
              )}
            </div>
          </div>

          {error && (
            <div role="alert" className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
              <p className="text-sm text-kumo-danger">{error}</p>
              <Button size="sm" variant="secondary" onClick={reload}>
                Try again
              </Button>
            </div>
          )}

          {!data ? (
            <div className="flex justify-center py-20">
              <Loader />
            </div>
          ) : data.rows.length === 0 ? (
            <EmptyNote title={data.all === 0 ? "Nothing recorded yet" : "Nothing matches your filters"}>
              {data.all === 0 ? "Entries appear here from now on, as you and your staff work in this space." : "Try other dates, people or words."}
            </EmptyNote>
          ) : (
            <ul aria-busy={loading} className={cn("divide-y divide-kumo-line", loading && "opacity-60")}>
              {data.rows.map((r) => (
                <li key={r.id} className="space-y-2 px-4 py-3 sm:px-5">
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-kumo-default wrap-anywhere">{r.summary}</p>
                      <p className="text-sm text-kumo-subtle wrap-anywhere">
                        {r.actorName}
                        {r.actorRole && ` (${r.actorRole})`}, {SPACE_LOG_SECTIONS[r.section] ?? "Other"}
                      </p>
                      {r.reason && <p className="text-sm text-kumo-subtle wrap-anywhere">Reason: {r.reason}</p>}
                    </div>
                    <time dateTime={r.createdAt} className="shrink-0 text-sm text-kumo-subtle">
                      {formatPHDateTime(r.createdAt)}
                    </time>
                  </div>
                  {r.changes.length > 0 && (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        aria-expanded={open === r.id}
                        aria-label={`${open === r.id ? "Hide" : "Show"} details: ${r.summary}`}
                        onClick={() => setOpen(open === r.id ? null : r.id)}
                      >
                        {open === r.id ? "Hide details" : "Show details"}
                      </Button>
                      {open === r.id && (
                        <dl className="divide-y divide-kumo-line rounded-lg border border-kumo-line text-sm">
                          {r.changes.map((c, i) => (
                            <div key={i} className="grid gap-1 p-3 sm:grid-cols-3 sm:gap-3">
                              <dt className="font-medium text-kumo-default wrap-anywhere">{c.field}</dt>
                              <dd className="text-kumo-subtle wrap-anywhere">Before: {c.before}</dd>
                              <dd className="text-kumo-default wrap-anywhere">After: {c.after}</dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}

          {data && <Pager page={loading ? page : data.page} total={data.total} onChange={setPage} />}
        </Panel>
      )}
    </AdminPage>
  );
}
