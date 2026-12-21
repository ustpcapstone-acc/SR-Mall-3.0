"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Checkbox, InputArea, Select, Table, cn } from "@cloudflare/kumo";
import { toast } from "sonner";
import {
  saveOfficeVisitAction,
  undoOfficeVisitAction,
  type OfficeVisitRow,
  type OfficeVisitsData,
} from "@/app/actions/office-visits";
import { AdminDialog, EmptyNote, Pager, Panel, Person, SearchField } from "@/components/admin/page-kit";
import { VISIT_NOTE_MAX, type VisitStatus } from "@/lib/approved-unit";
import { PAGE_SIZE } from "@/lib/paging";
import { formatPHDate } from "@/lib/ph-date";

const STATUS: Record<VisitStatus, { label: string; tone: string }> = {
  NOT_VISITED: { label: "Not visited yet", tone: "text-kumo-default" },
  INCOMPLETE: { label: "Visited, documents missing", tone: "text-kumo-warning" },
  COMPLETE: { label: "Documents complete", tone: "text-kumo-success" },
  APPLIED: { label: "Applied online", tone: "text-kumo-default" },
  TENANT: { label: "Now a tenant", tone: "text-kumo-success" },
  RELEASED: { label: "Unit no longer held", tone: "text-kumo-subtle" },
};
const FILTERS: Record<string, string> = {
  ALL: "All statuses",
  ...Object.fromEntries(Object.entries(STATUS).map(([key, s]) => [key, s.label])),
};
/** The unit still waits for this customer. */
export const isOpenVisit = (r: OfficeVisitRow) => r.status !== "TENANT" && r.status !== "RELEASED";

const heldFor = (r: OfficeVisitRow) => {
  if (!isOpenVisit(r)) return "-";
  if (r.status === "COMPLETE" || r.status === "APPLIED") return "Stays held";
  return r.until ? formatPHDate(r.until) : "No time limit";
};

/** Customers with an approved unit: who came to the office and what they handed in. `data` is null when it couldn't be loaded. */
export function OfficeVisits({ data, onChanged }: { data: OfficeVisitsData | null; onChanged: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [recording, setRecording] = useState<OfficeVisitRow | null>(null);

  const q = query.trim().toLowerCase().replace(/^unit\s+/, "");
  const rows = (data?.rows ?? []).filter(
    (r) =>
      (filter === "ALL" || r.status === filter) &&
      (!q || [r.unitId, r.customer.name, r.customer.email].some((v) => v.toLowerCase().includes(q))),
  );
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / PAGE_SIZE)));

  return (
    <>
      <Panel
        flush
        title="Office visits"
        description="Customers with an approved unit. When one comes to the office, record the visit and tick the documents they hand in."
        actions={
          <>
            <Select
              aria-label="Status"
              value={filter}
              items={FILTERS}
              onValueChange={(v) => {
                setFilter((v as string) || "ALL");
                setPage(1);
              }}
              className="w-full sm:w-56"
            >
              {Object.entries(FILTERS).map(([value, label]) => (
                <Select.Option key={value} value={value}>
                  {label}
                </Select.Option>
              ))}
            </Select>
            <SearchField
              value={query}
              onChange={(v) => {
                setQuery(v);
                setPage(1);
              }}
              placeholder="Search customer or unit"
            />
          </>
        }
      >
        {!data ? (
          <EmptyNote title="Couldn't load the office visits">Reload the page to try again.</EmptyNote>
        ) : data.rows.length === 0 ? (
          <EmptyNote title="No approved units waiting">After you approve a reservation, the customer shows here.</EmptyNote>
        ) : rows.length === 0 ? (
          <EmptyNote
            title="No customers match"
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setQuery("");
                  setFilter("ALL");
                }}
              >
                Clear search
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.Head>Unit</Table.Head>
                  <Table.Head>Customer</Table.Head>
                  <Table.Head>Status</Table.Head>
                  <Table.Head>Documents</Table.Head>
                  <Table.Head>Held until</Table.Head>
                  <Table.Head className="text-right">Actions</Table.Head>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map((r) => {
                  const missing = r.checklist.filter((i) => !i.received);
                  const gmail = /@gmail\.com$/i.test(r.customer.email);
                  return (
                    <Table.Row key={r.reservationId}>
                      <Table.Cell>
                        <p className="whitespace-nowrap font-medium text-kumo-default">Unit {r.unitId}</p>
                      </Table.Cell>
                      <Table.Cell>
                        <Person name={r.customer.name} detail={r.customer.email} image={r.customer.avatarUrl} />
                      </Table.Cell>
                      <Table.Cell>
                        <p className={cn("whitespace-nowrap text-sm font-semibold", STATUS[r.status].tone)}>{STATUS[r.status].label}</p>
                        {r.visitedAt && (
                          <p className="text-sm text-kumo-subtle">
                            Visited {formatPHDate(r.visitedAt)}
                            {r.recordedBy && `, recorded by ${r.recordedBy}`}
                          </p>
                        )}
                      </Table.Cell>
                      <Table.Cell>
                        <p className="whitespace-nowrap text-sm tabular-nums text-kumo-default">
                          {r.checklist.length - missing.length} of {r.checklist.length}
                        </p>
                        {r.status === "INCOMPLETE" && (
                          <p className="min-w-40 max-w-xs text-sm text-kumo-subtle">Missing: {missing.map((i) => i.title).join(", ")}</p>
                        )}
                      </Table.Cell>
                      <Table.Cell>
                        <p className="whitespace-nowrap text-sm text-kumo-default">{heldFor(r)}</p>
                      </Table.Cell>
                      <Table.Cell>
                        <div className="flex flex-col items-end gap-2">
                          {isOpenVisit(r) && (
                            <Button
                              size="sm"
                              variant={r.status === "COMPLETE" || r.status === "APPLIED" ? "secondary" : "primary"}
                              aria-label={`${r.visitedAt ? "Update" : "Record"} the visit of ${r.customer.name} for Unit ${r.unitId}`}
                              onClick={() => setRecording(r)}
                            >
                              {r.visitedAt ? "Update visit" : "Record visit"}
                            </Button>
                          )}
                          {r.status === "COMPLETE" && data.canAddAccount && gmail && (
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={() => router.push(`/admindashboard/tenant-monitoring?addAccount=${encodeURIComponent(r.userId)}`)}
                            >
                              Create tenant account
                            </Button>
                          )}
                        </div>
                        {r.status === "COMPLETE" && !gmail && (
                          <p className="ml-auto mt-1 min-w-48 max-w-xs text-right text-sm text-kumo-subtle">
                            The office can only make tenant accounts for a Gmail address. Ask the customer to apply online.
                          </p>
                        )}
                      </Table.Cell>
                    </Table.Row>
                  );
                })}
              </Table.Body>
            </Table>
          </div>
        )}
        {rows.length > PAGE_SIZE && <Pager page={current} total={rows.length} onChange={setPage} />}
      </Panel>

      {recording && (
        <VisitForm
          row={recording}
          onClose={() => setRecording(null)}
          onSaved={() => {
            setRecording(null);
            onChanged();
          }}
        />
      )}
    </>
  );
}

function VisitForm({ row, onClose, onSaved }: { row: OfficeVisitRow; onClose: () => void; onSaved: () => void }) {
  const [received, setReceived] = useState(() => new Set(row.checklist.filter((i) => i.received).map((i) => i.id)));
  const [note, setNote] = useState(row.note ?? "");
  const [busy, setBusy] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = row.checklist.length;
  const complete = received.size === total;

  const run = async () => {
    setBusy(true);
    setError(null);
    const res = await (
      undoing ? undoOfficeVisitAction(row.reservationId) : saveOfficeVisitAction(row.reservationId, [...received], note)
    ).catch(() => ({ success: false as const, error: "Couldn't save the visit. Please try again." }));
    setBusy(false);
    if (!res.success) return setError(res.error);
    toast.success(undoing ? "Visit undone" : complete ? `${row.customer.name}'s documents are complete` : "Visit saved");
    onSaved();
  };

  const tick = (id: string, on: boolean) =>
    setReceived((old) => {
      const next = new Set(old);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const alert = error && (
    <p role="alert" className="text-sm text-kumo-danger">
      {error}
    </p>
  );

  if (undoing) {
    return (
      <AdminDialog
        open
        onClose={() => !busy && setUndoing(false)}
        size="sm"
        title="Undo this visit?"
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => setUndoing(false)}>
              Go back
            </Button>
            <Button variant="destructive" loading={busy} onClick={run}>
              Undo visit
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-kumo-default">
            {row.customer.name} goes back to not visited yet. The ticked documents and the note are cleared.
          </p>
          {alert}
        </div>
      </AdminDialog>
    );
  }

  return (
    <AdminDialog
      open
      onClose={() => !busy && onClose()}
      size="lg"
      title={row.visitedAt ? "Update office visit" : "Record office visit"}
      description={`Unit ${row.unitId}, ${row.customer.name} (${row.customer.email})`}
      footer={
        <>
          {row.visitedAt && (
            <Button variant="secondary-destructive" disabled={busy} onClick={() => setUndoing(true)} className="mr-auto">
              Undo visit
            </Button>
          )}
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={run}>
            Save visit
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-kumo-default">Documents received</p>
            {total > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setReceived(complete ? new Set() : new Set(row.checklist.map((i) => i.id)))}
              >
                {complete ? "Clear all" : "Tick all"}
              </Button>
            )}
          </div>
          {total === 0 ? (
            <p className="text-sm text-kumo-subtle">The list of what to bring is empty, so saving the visit makes it complete.</p>
          ) : (
            <>
              <ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
                {row.checklist.map((item) => (
                  <li key={item.id} className="px-4 py-3">
                    <Checkbox label={item.title} checked={received.has(item.id)} onCheckedChange={(v) => tick(item.id, v === true)} />
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-sm text-kumo-subtle" role="status">
                {complete
                  ? `Complete. Unit ${row.unitId} stays held while you make the tenant account.`
                  : `${received.size} of ${total} received.`}
              </p>
            </>
          )}
        </div>
        <InputArea
          label="Note to the customer"
          description="Optional. They see it on their account page."
          rows={3}
          maxLength={VISIT_NOTE_MAX}
          placeholder="Bring the original of your BIR certificate"
          value={note}
          onValueChange={setNote}
          className="w-full"
        />
        {alert}
      </div>
    </AdminDialog>
  );
}
