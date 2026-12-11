"use client";

import { useMemo, useState } from "react";
import { Banner, Button, Dialog, Input, InputArea, Loader, Table, Tabs } from "@cloudflare/kumo";
import { toast } from "sonner";
import {
  editLeaseAction,
  endLeaseAction,
  listRenewalsAction,
  recordRenewalAction,
  saveLeaseSettingsAction,
  type RenewalRow,
} from "@/app/actions/leasing";
import { useMyStaffAccess } from "@/lib/use-staff-access";
import { STAGE_LABEL, UPCOMING_WINDOW_DAYS, addDays, daysUntil, peso, renewalStage, type LeaseSettingsData, type RenewalStage } from "@/lib/leasing";
import { paidThroughAfter } from "@/lib/rent-bills";
import { useServerData } from "@/lib/use-server-page";
import { formatPHDate, phDayStart, toPHDateInput } from "@/lib/ph-date";
import {
  DialogHeader,
  InvoiceButton,
  PaymentFields,
  StatusText,
  initialPayment,
  toPaymentForm,
} from "@/components/leasing/shared";
import { useDraft } from "@/lib/drafts/use-draft";
import { DraftNote } from "@/components/drafts/draft-note";
import { ContractButton, ContractStatusText } from "@/components/leasing/contract-dialog";
import { SearchField, Stat, StatRow } from "@/components/admin/page-kit";

type Tab = "UPCOMING" | "DUE" | "GRACE" | "OVERDUE" | "ACTIVE" | "ENDED" | "SETTINGS";

function whenText(l: RenewalRow) {
  const d = daysUntil(l.endDate);
  if (l.status !== "ACTIVE") return l.endedAt ? `Ended ${formatPHDate(l.endedAt)}` : "Ended";
  if (d > 0) return `Due in ${d} day${d === 1 ? "" : "s"}`;
  if (d === 0) return "Due today";
  return `${-d} day${d === -1 ? "" : "s"} late`;
}

export default function RenewalsPage() {
  // Loads again every minute and on return to the tab, so counts stay current.
  const { data, error, reload } = useServerData(null, listRenewalsAction, null, { live: true });
  const [tab, setTab] = useState<Tab>("UPCOMING");
  const [renewId, setRenewId] = useState<string | null>(null);
  const [endId, setEndId] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  // Ending leases and reminder settings need the Leasing permission.
  const myAccess = useMyStaffAccess();
  const canLease = !!myAccess && (myAccess.isSuperuser || myAccess.permissions.includes("leasing"));

  const byTab = useMemo(() => {
    const groups: Record<Exclude<Tab, "SETTINGS">, RenewalRow[]> = { UPCOMING: [], DUE: [], GRACE: [], OVERDUE: [], ACTIVE: [], ENDED: [] };
    for (const l of data?.leases ?? []) {
      if (l.status !== "ACTIVE") groups.ENDED.push(l);
      else groups[(l.stage ?? "ACTIVE") as RenewalStage].push(l);
    }
    groups.ENDED.sort((a, b) => (b.endedAt ?? "").localeCompare(a.endedAt ?? ""));
    return groups;
  }, [data]);

  const leases = data?.leases ?? [];
  const renewing = leases.find((l) => l.id === renewId) ?? null;
  const ending = leases.find((l) => l.id === endId) ?? null;
  const editing = leases.find((l) => l.id === editId) ?? null;
  const tabs: { value: Tab; label: string }[] = [
    { value: "UPCOMING", label: `Upcoming (${byTab.UPCOMING.length})` },
    { value: "DUE", label: `Due today (${byTab.DUE.length})` },
    { value: "GRACE", label: `Grace period (${byTab.GRACE.length})` },
    { value: "OVERDUE", label: `Overdue (${byTab.OVERDUE.length})` },
    { value: "ACTIVE", label: `Paid ahead (${byTab.ACTIVE.length})` },
    { value: "ENDED", label: `Ended (${byTab.ENDED.length})` },
    ...(canLease ? [{ value: "SETTINGS" as const, label: "Settings" }] : []),
  ];
  const words = search.trim().toLowerCase();
  const list = (tab === "SETTINGS" ? [] : byTab[tab]).filter(
    (l) => !words || [l.shopName, l.ownerName, `unit ${l.unitId}`].some((v) => (v || "").toLowerCase().includes(words)),
  );
  const late = [...byTab.GRACE, ...byTab.OVERDUE];
  const rentAtRisk = late.reduce((sum, l) => sum + l.monthlyRent, 0);
  const reach = Math.max(UPCOMING_WINDOW_DAYS, ...(data?.settings.reminderDays ?? []));
  const graceDays = data?.settings.graceDays ?? 0;
  const ABOUT: Record<Tab, string> = {
    UPCOMING: `Due within the next ${reach} days.`,
    DUE: "Paid through today.",
    GRACE: `Late, but inside the ${graceDays} day grace period.`,
    OVERDUE: "Past the grace period. The daily job removes them unless something is holding it.",
    ACTIVE: `Paid for more than ${reach} days ahead.`,
    ENDED: "Leases that ended in the last 90 days.",
    SETTINGS: "",
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6 sm:p-8">
      <header>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-kumo-default">Renewals</h1>
        <p className="mt-1 max-w-2xl text-sm text-kumo-subtle">
          Each lease is paid through a date. Tenants are reminded before it, get a grace period after it, and are removed
          from the space automatically if they still have not paid when the grace period ends.
        </p>
      </header>

      {data && (
        <StatRow>
          <Stat
            label="Due soon"
            value={byTab.UPCOMING.length + byTab.DUE.length}
            hint={byTab.DUE.length ? `${byTab.DUE.length} due today` : `Within ${reach} days`}
            tone={byTab.DUE.length ? "warning" : "default"}
            onClick={() => setTab(byTab.DUE.length ? "DUE" : "UPCOMING")}
            active={tab === "UPCOMING" || tab === "DUE"}
          />
          <Stat
            label="In grace period"
            value={byTab.GRACE.length}
            hint={`${graceDays} day grace period`}
            tone={byTab.GRACE.length ? "warning" : "default"}
            onClick={() => setTab("GRACE")}
            active={tab === "GRACE"}
          />
          <Stat
            label="Overdue"
            value={byTab.OVERDUE.length}
            hint="Past the grace period"
            tone={byTab.OVERDUE.length ? "danger" : "default"}
            onClick={() => setTab("OVERDUE")}
            active={tab === "OVERDUE"}
          />
          <Stat
            label="Monthly rent at risk"
            value={peso(rentAtRisk)}
            hint={late.length ? `${late.length} late lease${late.length === 1 ? "" : "s"}` : "No late leases"}
            tone={rentAtRisk ? "danger" : "default"}
          />
        </StatRow>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <SearchField value={search} onChange={setSearch} placeholder="Search shop, owner or unit" />
      </div>

      <div className="overflow-x-auto">
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} tabs={tabs} />
      </div>

      {!!data?.unleased.length && (
        <Banner
          description={`${data.unleased.length === 1 ? "1 occupied space has" : `${data.unleased.length} occupied spaces have`} no lease, so ${data.unleased.length === 1 ? "it is" : "they are"} not listed here and no reminders are sent: Unit ${data.unleased.join(", Unit ")}.`}
        />
      )}

      {ABOUT[tab] && data && <p className="text-sm text-kumo-subtle">{ABOUT[tab]}</p>}

      {error && !data ? (
        <Banner variant="error" description={error} />
      ) : !data ? (
        <div className="flex justify-center py-20">
          <Loader />
        </div>
      ) : tab === "SETTINGS" ? (
        <SettingsForm key={JSON.stringify(data.settings)} settings={data.settings} onSaved={reload} />
      ) : list.length === 0 ? (
        <p className="rounded-xl border border-kumo-line bg-kumo-base p-8 text-center text-sm text-kumo-subtle">
          {words ? "No leases match your search." : "No leases here right now."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-kumo-line bg-kumo-base">
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.Head>Tenant</Table.Head>
                <Table.Head>Space</Table.Head>
                <Table.Head>Paid through</Table.Head>
                <Table.Head>Status</Table.Head>
                <Table.Head className="text-right">Actions</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {list.map((l) => (
                <Table.Row key={l.id}>
                  <Table.Cell>
                    <p className="font-medium text-kumo-default">{l.shopName}</p>
                    <p className="text-sm text-kumo-subtle">{l.ownerName}</p>
                  </Table.Cell>
                  <Table.Cell>
                    <p className="font-medium text-kumo-default">Unit {l.unitId}</p>
                    <p className="text-sm text-kumo-subtle">{peso(l.monthlyRent)} a month</p>
                    {l.contract ? (
                      <p className="text-xs text-kumo-subtle">
                        Contract to {formatPHDate(addDays(l.contract.endDate, -1))}: <ContractStatusText status={l.contract.status} />
                      </p>
                    ) : (
                      l.status === "ACTIVE" && <p className="text-xs text-kumo-warning">No contract yet</p>
                    )}
                  </Table.Cell>
                  <Table.Cell>
                    <p className="text-sm text-kumo-default">{formatPHDate(l.endDate)}</p>
                    <p className="text-sm text-kumo-subtle">{whenText(l)}</p>
                  </Table.Cell>
                  <Table.Cell>
                    {l.status === "ACTIVE" && l.stage ? (
                      <>
                        <StatusText status={l.stage} label={STAGE_LABEL[l.stage]} />
                        {(l.stage === "GRACE" || l.stage === "OVERDUE") && (
                          <p className="text-xs text-kumo-subtle">
                            Grace {l.stage === "OVERDUE" ? "ended" : "ends"} {formatPHDate(l.graceEnds)}
                          </p>
                        )}
                        {l.openBill && (
                          <p className={`max-w-56 text-xs ${l.openBill.checking ? "text-kumo-warning" : "text-kumo-subtle"}`}>
                            {l.openBill.checking
                              ? `Payment proof to check for ${l.openBill.invoiceNumber}`
                              : `Bill ${l.openBill.invoiceNumber} sent, not paid`}
                          </p>
                        )}
                        {l.hold && <p className="max-w-56 text-xs text-kumo-warning">Not removed yet: {l.hold}.</p>}
                      </>
                    ) : (
                      <>
                        <StatusText status="ENDED" />
                        {l.endReason && <p className="max-w-56 text-xs text-kumo-subtle">{l.endReason}</p>}
                      </>
                    )}
                  </Table.Cell>
                  <Table.Cell className="text-right">
                    <div className="flex justify-end gap-2">
                      {l.lastInvoiceId && <InvoiceButton invoiceId={l.lastInvoiceId} label="Last invoice" />}
                      <ContractButton leaseId={l.id} onChanged={reload} />
                      {l.status === "ACTIVE" && (
                        <>
                          {canLease && (
                            <>
                              <Button size="sm" variant="secondary-destructive" onClick={() => setEndId(l.id)}>
                                End lease
                              </Button>
                              <Button size="sm" variant="secondary" onClick={() => setEditId(l.id)}>
                                Edit
                              </Button>
                            </>
                          )}
                          <Button size="sm" variant="primary" onClick={() => setRenewId(l.id)}>
                            Record payment
                          </Button>
                        </>
                      )}
                    </div>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </div>
      )}

      <Dialog.Root open={!!renewing} onOpenChange={(o) => !o && setRenewId(null)}>
        <Dialog size="lg" className="max-h-[90svh] w-[calc(100vw-1.5rem)] max-w-xl overflow-y-auto p-5 sm:p-7">
          {renewing && (
            <RenewForm
              key={renewing.id}
              lease={renewing}
              onDone={() => {
                setRenewId(null);
                reload();
              }}
            />
          )}
        </Dialog>
      </Dialog.Root>

      <Dialog.Root open={!!editing} onOpenChange={(o) => !o && setEditId(null)}>
        <Dialog size="base" className="max-h-[90svh] w-[calc(100vw-1.5rem)] max-w-md overflow-y-auto p-5 sm:p-7">
          {editing && data && (
            <EditForm
              key={editing.id}
              lease={editing}
              settings={data.settings}
              onDone={() => {
                setEditId(null);
                reload();
              }}
            />
          )}
        </Dialog>
      </Dialog.Root>

      <Dialog.Root open={!!ending} onOpenChange={(o) => !o && setEndId(null)}>
        <Dialog size="base" className="w-[calc(100vw-1.5rem)] max-w-md p-5 sm:p-7">
          {ending && (
            <EndForm
              key={ending.id}
              lease={ending}
              onDone={() => {
                setEndId(null);
                reload();
              }}
            />
          )}
        </Dialog>
      </Dialog.Root>
    </div>
  );
}

function RenewForm({ lease, onDone }: { lease: RenewalRow; onDone: () => void }) {
  const open = lease.openBill;
  const extra = open ? Math.round((open.amount - open.months * lease.monthlyRent) * 100) / 100 : 0;
  const [payment, setPayment] = useState(() => {
    const start = initialPayment(open?.months ?? 1, lease.monthlyRent);
    return open ? { ...start, amount: String(open.amount) } : start;
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ invoiceId: string; paidThrough: string } | null>(null);
  const months = Number(payment.months) || 0;
  // The same rule the server uses.
  const newDate = months > 0 && months >= (open?.months ?? 0) ? paidThroughAfter(lease.endDate, months, open) : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await recordRenewalAction(lease.id, toPaymentForm(payment));
    setSaving(false);
    if (!res.success) return setError(res.error);
    toast.success(`Unit ${lease.unitId} renewed. The e-invoice was sent.`);
    setDone({ invoiceId: res.invoiceId, paidThrough: res.paidThrough });
  };

  if (done) {
    return (
      <>
        <DialogHeader title="Renewal recorded" />
        <p className="text-sm text-kumo-default">
          {lease.shopName} is paid through {formatPHDate(done.paidThrough)}, and the paid e-invoice was sent to them.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <InvoiceButton invoiceId={done.invoiceId} label="Download e-invoice" size="base" />
          <Button variant="primary" onClick={onDone}>
            Done
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      <DialogHeader
        title={`Renew Unit ${lease.unitId}`}
        description={`${lease.shopName}, paid through ${formatPHDate(lease.endDate)}`}
      />
      <form onSubmit={submit} className="space-y-4">
        {error && <Banner variant="error" description={error} />}
        {open && (
          <Banner
            variant={open.checking ? "error" : "default"}
            description={
              open.checking
                ? `A deposit slip is waiting for bill ${open.invoiceNumber}. Approve or reject it on Payments before recording a renewal.`
                : `Bill ${open.invoiceNumber} for ${peso(open.amount)} was already sent. This payment settles it first.`
            }
          />
        )}
        <PaymentFields value={payment} onChange={setPayment} monthlyRent={lease.monthlyRent} monthsLabel="Months to add" extra={extra} />
        {newDate && <p className="text-sm text-kumo-subtle">New paid-through date: {formatPHDate(newDate)}.</p>}
        <div className="flex justify-end gap-2">
          <Dialog.Close render={(props) => <Button {...props} variant="secondary">Cancel</Button>} />
          <Button type="submit" variant="primary" loading={saving} disabled={open?.checking}>
            Record and send e-invoice
          </Button>
        </div>
      </form>
    </>
  );
}

function EditForm({ lease, settings, onDone }: { lease: RenewalRow; settings: LeaseSettingsData; onDone: () => void }) {
  const saved = toPHDateInput(lease.endDate);
  const [paidThrough, setPaidThrough] = useState(saved);
  const [rent, setRent] = useState(String(lease.monthlyRent));
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Moving the date back far enough makes the daily job end the lease.
  const removes =
    paidThrough !== saved && /^\d{4}-\d{2}-\d{2}$/.test(paidThrough) && renewalStage(phDayStart(paidThrough), settings) === "OVERDUE";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await editLeaseAction(lease.id, { paidThrough, monthlyRent: Number(rent), reason });
    setSaving(false);
    if (!res.success) return setError(res.error);
    toast.success(`Unit ${lease.unitId} updated. The tenant was told.`);
    onDone();
  };

  return (
    <>
      <DialogHeader title={`Edit lease for Unit ${lease.unitId}`} description={`${lease.shopName}. Use this to correct a mistake.`} />
      <form onSubmit={submit} className="space-y-4">
        {error && <Banner variant="error" description={error} />}
        <Input label="Paid through" type="date" value={paidThrough} onChange={(e) => setPaidThrough(e.target.value)} className="w-full" required />
        {removes && (
          <Banner
            variant="error"
            description="This date is past the grace period. The daily job will end the lease unless a payment is recorded."
          />
        )}
        <Input
          label="Monthly rent (PHP)"
          description="Bills already sent keep their amount."
          type="number"
          min={1}
          step="0.01"
          value={rent}
          onChange={(e) => setRent(e.target.value)}
          className="w-full"
          required
        />
        <InputArea label="Reason" description="Saved in the audit log." value={reason} onValueChange={setReason} maxLength={500} required />
        <p className="text-sm text-kumo-subtle">
          Editing does not change a payment already recorded. To undo a wrong payment, void it on Tenant Monitoring.
        </p>
        <div className="flex justify-end gap-2">
          <Dialog.Close render={(props) => <Button {...props} variant="secondary">Cancel</Button>} />
          <Button type="submit" variant="primary" loading={saving}>
            Save changes
          </Button>
        </div>
      </form>
    </>
  );
}

function EndForm({ lease, onDone }: { lease: RenewalRow; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const draft = useDraft({
    form: "admin.end-lease",
    scope: [lease.id],
    value: { reason },
    initial: { reason: "" },
    onRestore: (saved) => setReason(saved.reason),
  });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await draft.send(() => endLeaseAction(lease.id, reason));
    setSaving(false);
    if (!res) return;
    if (!res.success) return setError(res.error);
    draft.clear();
    toast.success(`Lease ended. Unit ${lease.unitId} is available again.`);
    onDone();
  };

  return (
    <>
      <DialogHeader title={`End lease for Unit ${lease.unitId}?`} description={`${lease.shopName} loses the space and it becomes available.`} />
      <form onSubmit={submit} className="space-y-4">
        {error && <Banner variant="error" description={error} />}
        <InputArea label="Reason" description="The tenant will see this." value={reason} onValueChange={setReason} maxLength={500} required />
        <DraftNote draft={draft} />
        <div className="flex justify-end gap-2">
          <Dialog.Close render={(props) => <Button {...props} variant="secondary">Cancel</Button>} />
          <Button type="submit" variant="destructive" loading={saving}>
            End lease
          </Button>
        </div>
      </form>
    </>
  );
}

function SettingsForm({ settings, onSaved }: { settings: LeaseSettingsData; onSaved: () => void }) {
  const [reminders, setReminders] = useState(settings.reminderDays.join(", "));
  const [grace, setGrace] = useState(String(settings.graceDays));
  const [finalWarning, setFinalWarning] = useState(String(settings.finalWarningDays));
  const [billDays, setBillDays] = useState(String(settings.billDaysBefore));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const draft = useDraft({
    form: "admin.lease-settings",
    editing: true,
    value: { reminders, grace, finalWarning, billDays },
    initial: {
      reminders: settings.reminderDays.join(", "),
      grace: String(settings.graceDays),
      finalWarning: String(settings.finalWarningDays),
      billDays: String(settings.billDaysBefore),
    },
    onRestore: (saved) => {
      setReminders(saved.reminders);
      setGrace(saved.grace);
      setFinalWarning(saved.finalWarning);
      setBillDays(saved.billDays ?? String(settings.billDaysBefore));
    },
  });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await draft.send(() =>
      saveLeaseSettingsAction({
        reminderDays: reminders.split(/[\s,]+/).filter(Boolean).map(Number),
        graceDays: Number(grace),
        finalWarningDays: Number(finalWarning),
        billDaysBefore: Number(billDays),
      }),
    );
    setSaving(false);
    if (!res) return;
    if (!res.success) return setError(res.error);
    draft.clear();
    toast.success("Renewal settings saved.");
    onSaved();
  };

  const g = Number(grace) || 0;
  const f = Number(finalWarning) || 0;

  return (
    <form onSubmit={submit} className="max-w-xl space-y-5 rounded-xl border border-kumo-line bg-kumo-base p-5 sm:p-6">
      {error && <Banner variant="error" description={error} />}
      <Input
        label="Reminder days before the due date"
        description="Separate with commas, for example 7, 1. Up to 5 reminders."
        value={reminders}
        onChange={(e) => setReminders(e.target.value)}
        required
      />
      <Input
        label="Grace period (days)"
        description="How long after the due date the tenant can still pay. 0 removes them the day after the due date."
        type="number"
        min={0}
        max={60}
        value={grace}
        onChange={(e) => setGrace(e.target.value)}
        required
      />
      <Input
        label="Final warning (days before removal)"
        description="A last notice during the grace period. 0 turns it off."
        type="number"
        min={0}
        max={60}
        value={finalWarning}
        onChange={(e) => setFinalWarning(e.target.value)}
        required
      />
      <Input
        label="Create rent bills (days before the due date)"
        description="A draft waits on the Payments page until it is reviewed and sent."
        type="number"
        min={1}
        max={30}
        value={billDays}
        onChange={(e) => setBillDays(e.target.value)}
        required
      />
      <div className="rounded-lg bg-kumo-recessed p-4 text-sm text-kumo-default">
        <p className="font-medium">What tenants get</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-kumo-subtle">
          <li>Reminders {reminders || "-"} days before the due date</li>
          <li>A notice on the due date</li>
          <li>A notice when the grace period starts (day after the due date)</li>
          {g > 0 && f > 0 && f <= g && <li>A final warning {f} day{f === 1 ? "" : "s"} before removal</li>}
          <li>A notice when they are removed, {g + 1} day{g === 0 ? "" : "s"} after the due date</li>
        </ul>
      </div>
      <DraftNote draft={draft} />
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={saving}>
          Save settings
        </Button>
      </div>
    </form>
  );
}
