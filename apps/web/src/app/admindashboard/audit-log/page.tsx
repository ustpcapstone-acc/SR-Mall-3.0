"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button, Input, Loader, Select, Table, cn } from "@cloudflare/kumo";
import { DownloadSimple } from "@phosphor-icons/react";
import { AdminDialog, AdminPage, EmptyNote, Pager, Panel, SearchField } from "@/components/admin/page-kit";
import { todayPH } from "@/components/leasing/shared";
import { exportAuditLogAction, getAuditLogAction } from "@/app/actions/audit";
import { AUDIT_ACTIONS, AUDIT_AREAS, auditCsv, auditWho, type AuditFilter, type AuditRow } from "@/lib/audit";
import { formatPHDateTime } from "@/lib/ph-date";
import { useDebounced, usePageFor, useServerData } from "@/lib/use-server-page";

const NONE = { search: "", actorId: "", area: "", action: "", from: "", to: "" };

/** Quick date ranges: how many days back from today, Philippine time. */
const RANGES = [
  { label: "Today", days: 0 },
  { label: "Last 7 days", days: 6 },
  { label: "Last 30 days", days: 29 },
] as const;

const daysAgoPH = (days: number) => {
  const d = new Date(`${todayPH()}T12:00:00+08:00`);
  d.setDate(d.getDate() - days);
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
};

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
      className="w-48"
    >
      {Object.entries(options).map(([key, text]) => (
        <Select.Option key={key} value={key}>
          {text}
        </Select.Option>
      ))}
    </Select>
  );
}

const failed = (r: AuditRow) => r.action === "SIGN_IN_FAILED";

/** Who did what in the staff portal. For the superuser; nothing can be edited. */
export default function AuditLogPage() {
  const [filter, setFilter] = useState(NONE);
  const [open, setOpen] = useState<AuditRow | null>(null);
  const [making, setMaking] = useState(false);
  const set = (change: Partial<typeof NONE>) => setFilter((f) => ({ ...f, ...change }));

  const search = useDebounced(filter.search.trim());
  const query: AuditFilter = { ...filter, search };
  const [page, setPage] = usePageFor(JSON.stringify(query));
  const { data, error, loading, reload } = useServerData({ ...query, page }, getAuditLogAction, null, { live: true });
  const filtered = Object.values(filter).some(Boolean);

  const download = async () => {
    setMaking(true);
    try {
      const result = await exportAuditLogAction(query);
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([auditCsv(result.data.rows)], { type: "text/csv;charset=utf-8" }));
      link.download = `SR-Audit-Log-${todayPH()}.csv`;
      link.click();
      URL.revokeObjectURL(link.href);
      if (result.data.cut) toast.info("Only the newest 5,000 entries are in the file. Choose dates to get the rest.");
    } catch (e) {
      console.error("Audit log download error:", e);
      toast.error("Couldn't create the spreadsheet.");
    } finally {
      setMaking(false);
    }
  };

  return (
    <AdminPage
      title="Audit Log"
      description="Who did what in the staff portal, and when. Entries can't be changed or removed."
      actions={
        <>
          <Button variant="secondary" icon={<DownloadSimple />} loading={making} disabled={!data?.total} onClick={download}>
            Download spreadsheet
          </Button>
        </>
      }
    >
      <Panel flush>
        <div className="space-y-3 border-b border-kumo-line p-4 sm:px-5">
          <SearchField
            value={filter.search}
            onChange={(v) => set({ search: v })}
            placeholder="Search what happened, name, email or reason"
            className="sm:w-96"
          />
          <div className="flex flex-wrap items-end gap-3">
            <Choice
              label="Staff"
              value={filter.actorId}
              all="Everyone"
              items={Object.fromEntries((data?.people ?? []).map((p) => [p.id, p.name]))}
              onChange={(actorId) => set({ actorId })}
            />
            <Choice label="Area" value={filter.area} all="All areas" items={AUDIT_AREAS} onChange={(area) => set({ area })} />
            <Choice label="Action" value={filter.action} all="All actions" items={AUDIT_ACTIONS} onChange={(action) => set({ action })} />
            <div role="group" aria-label="Quick dates" className="flex flex-wrap gap-1.5 pb-0.5">
              {RANGES.map((r) => {
                const from = daysAgoPH(r.days);
                const on = filter.from === from && filter.to === todayPH();
                return (
                  <Button key={r.label} size="sm" variant={on ? "primary" : "secondary"} aria-pressed={on} onClick={() => set({ from, to: todayPH() })}>
                    {r.label}
                  </Button>
                );
              })}
            </div>
            <Input label="From" type="date" value={filter.from} max={filter.to || todayPH()} onChange={(e) => set({ from: e.target.value })} className="w-44" />
            <Input label="To" type="date" value={filter.to} min={filter.from} max={todayPH()} onChange={(e) => set({ to: e.target.value })} className="w-44" />
            {filtered && (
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
          loading && (
            <div className="flex justify-center py-20">
              <Loader />
            </div>
          )
        ) : data.rows.length === 0 ? (
          <EmptyNote title={data.all === 0 ? "Nothing recorded yet" : "Nothing matches your filters"}>
            {data.all === 0 ? "Entries appear here from now on, as staff sign in and make changes." : "Try other dates, staff or words."}
          </EmptyNote>
        ) : (
          <div aria-busy={loading} className={cn("overflow-x-auto", loading && "pointer-events-none opacity-60")}>
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.Head>Date and time</Table.Head>
                  <Table.Head>Who</Table.Head>
                  <Table.Head>What happened</Table.Head>
                  <Table.Head>Area</Table.Head>
                  <Table.Head className="text-right">Details</Table.Head>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {data.rows.map((r) => (
                  <Table.Row key={r.id}>
                    <Table.Cell className="whitespace-nowrap text-sm text-kumo-default">{formatPHDateTime(r.createdAt)}</Table.Cell>
                    <Table.Cell>
                      <p className="text-sm font-medium text-kumo-default wrap-anywhere">{auditWho(r)}</p>
                      {r.actorRole && <p className="text-sm text-kumo-subtle">{r.actorRole}</p>}
                    </Table.Cell>
                    <Table.Cell className="min-w-64">
                      <p className={cn("text-sm wrap-anywhere", failed(r) ? "font-medium text-kumo-danger" : "text-kumo-default")}>{r.summary}</p>
                      {r.reason && <p className="text-sm text-kumo-subtle wrap-anywhere">{r.reason}</p>}
                    </Table.Cell>
                    <Table.Cell className="whitespace-nowrap text-sm text-kumo-default">{AUDIT_AREAS[r.area] ?? r.area}</Table.Cell>
                    <Table.Cell className="text-right">
                      <Button size="sm" variant="secondary" onClick={() => setOpen(r)} aria-label={`Details: ${r.summary}`}>
                        View
                      </Button>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
        )}

        {data && <Pager page={loading ? page : data.page} total={data.total} onChange={setPage} />}
      </Panel>

      <AdminDialog open={!!open} onClose={() => setOpen(null)} size="lg" title={open?.summary ?? ""} description={open ? formatPHDateTime(open.createdAt) : undefined}>
        {open && (
          <div className="space-y-4">
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {(
                [
                  ["Who", auditWho(open)],
                  ["Email", open.actorEmail],
                  ["Role at the time", open.actorRole],
                  ["Area", AUDIT_AREAS[open.area] ?? open.area],
                  ["Action", AUDIT_ACTIONS[open.action] ?? open.action],
                  ["Reason", open.reason],
                ] as const
              )
                .filter(([, value]) => value)
                .map(([label, value]) => (
                  <div key={label} className="rounded-lg border border-kumo-line p-3">
                    <dt className="text-xs text-kumo-subtle">{label}</dt>
                    <dd className="mt-1 text-sm font-semibold text-kumo-default wrap-anywhere">{value}</dd>
                  </div>
                ))}
            </dl>
            {open.changes.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-kumo-line">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.Head>Field</Table.Head>
                      <Table.Head>Before</Table.Head>
                      <Table.Head>After</Table.Head>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {open.changes.map((c) => (
                      <Table.Row key={c.field}>
                        <Table.Cell className="text-sm font-medium text-kumo-default">{c.field}</Table.Cell>
                        <Table.Cell className="text-sm text-kumo-default wrap-anywhere">{c.before}</Table.Cell>
                        <Table.Cell className="text-sm text-kumo-default wrap-anywhere">{c.after}</Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            )}
          </div>
        )}
      </AdminDialog>
    </AdminPage>
  );
}
