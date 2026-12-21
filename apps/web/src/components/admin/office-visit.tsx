"use client";

import { useCallback, useEffect, useState } from "react";
import { Banner, Button, Input, InputArea, Loader } from "@cloudflare/kumo";
import { Plus } from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  followRequiredDocumentsAction,
  getOfficeVisitAction,
  removeBringItemAction,
  saveApprovedDaysAction,
  saveBringItemAction,
  type OfficeVisit,
} from "@/app/actions/approved-unit";
import { AdminDialog, EmptyNote, Panel } from "@/components/admin/page-kit";
import { MAX_APPROVED_DAYS, REMIND_DAYS, type BringItem } from "@/lib/approved-unit";
import { DESCRIPTION_MAX, REQUIREMENTS_MAX, TITLE_MAX, requirementLines } from "@/lib/required-documents";
import { useAutoRefresh } from "@/lib/use-auto-refresh";

type Result = { success: true } | { success: false; error: string };

/**
 * Admin > Documents: what a customer with an approved unit brings to the mall
 * office, and how many days they have. Customers see it on My Account.
 * `version` changes when the required documents do: the list can follow them.
 */
export function OfficeVisitSettings({ version }: { version: unknown }) {
  const [data, setData] = useState<OfficeVisit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Partial<BringItem> | null>(null);
  const [asking, setAsking] = useState<BringItem | "follow" | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await getOfficeVisitAction().catch(() => ({ success: false as const, error: "Couldn't load this list." }));
    if (res.success) {
      setData(res.data);
      setError(null);
    } else setError(res.error);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, version]);
  useAutoRefresh(load);

  const confirm = async () => {
    if (!asking) return;
    setBusy(true);
    const res: Result = await (asking === "follow" ? followRequiredDocumentsAction() : removeBringItemAction(asking.id)).catch(() => ({
      success: false as const,
      error: "Couldn't save the change.",
    }));
    setBusy(false);
    if (!res.success) return void toast.error(res.error);
    toast.success(asking === "follow" ? "The list follows the required documents again" : `${asking.title} removed`);
    setAsking(null);
    void load();
  };

  return (
    <>
      <Panel
        flush
        title="What to bring to the mall office"
        description="Customers with an approved unit see this list on their account page. Changes show there right away."
        actions={
          <Button variant="secondary" icon={<Plus />} disabled={!data} onClick={() => setDraft({})}>
            Add to the list
          </Button>
        }
      >
        {!data ? (
          error ? (
            <EmptyNote title="Couldn't load this list" action={<Button onClick={load}>Try again</Button>}>
              {error}
            </EmptyNote>
          ) : (
            <div className="flex justify-center py-12">
              <Loader />
            </div>
          )
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-kumo-line bg-kumo-recessed px-4 py-3 sm:px-5">
              <p className="max-w-2xl text-sm text-kumo-subtle">
                {data.own
                  ? "This is your own list. Changes in Required documents don't change it."
                  : "This list follows your required documents, plus the business permit. Once you change it here, it becomes a separate list, and the required documents stay as they are."}
              </p>
              {data.own && (
                <Button size="sm" variant="secondary" onClick={() => setAsking("follow")}>
                  Follow required documents
                </Button>
              )}
            </div>
            {data.items.length === 0 ? (
              <EmptyNote title="Nothing on the list">Customers are only told to have their account email ready.</EmptyNote>
            ) : (
              <ul className="divide-y divide-kumo-line">
                {data.items.map((item) => (
                  <li key={item.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
                    <div className="min-w-0">
                      <p className="break-words font-medium text-kumo-default">{item.title}</p>
                      {item.description && <p className="break-words text-sm text-kumo-subtle">{item.description}</p>}
                      {item.requirements && (
                        <ul className="mt-1 list-disc space-y-0.5 break-words pl-5 text-sm text-kumo-subtle">
                          {requirementLines(item.requirements).map((line, i) => (
                            <li key={i}>{line}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <Button size="sm" variant="secondary" aria-label={`Edit ${item.title} on the list`} onClick={() => setDraft(item)}>
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary-destructive"
                        aria-label={`Remove ${item.title} from the list`}
                        onClick={() => setAsking(item)}
                      >
                        Remove
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Panel>

      {data && <TimeLimit key={String(data.days)} days={data.days} onSaved={load} />}

      {draft && (
        <BringForm
          draft={draft}
          onClose={() => setDraft(null)}
          onSaved={() => {
            setDraft(null);
            void load();
          }}
        />
      )}

      <AdminDialog
        open={!!asking}
        onClose={() => !busy && setAsking(null)}
        size="sm"
        title={asking === "follow" ? "Follow the required documents?" : `Remove ${asking?.title ?? "this"}?`}
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => setAsking(null)}>
              Cancel
            </Button>
            <Button variant={asking === "follow" ? "primary" : "destructive"} loading={busy} onClick={confirm}>
              {asking === "follow" ? "Follow required documents" : "Remove"}
            </Button>
          </>
        }
      >
        <p className="text-sm text-kumo-default">
          {asking === "follow"
            ? "Your own list is deleted. Customers see the required documents and the business permit instead."
            : "Customers no longer see it on the list of what to bring. The required documents don't change."}
        </p>
      </AdminDialog>
    </>
  );
}

function TimeLimit({ days, onSaved }: { days: number | null; onSaved: () => void }) {
  const [value, setValue] = useState(days === null ? "" : String(days));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const wanted = value.trim() === "" ? null : Number(value);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res: Result = await saveApprovedDaysAction(wanted).catch(() => ({ success: false as const, error: "Couldn't save the time limit." }));
    setSaving(false);
    if (!res.success) return setError(res.error);
    toast.success(wanted === null ? "Approved units are held with no time limit" : `Approved units are held for ${wanted} day${wanted === 1 ? "" : "s"}`);
    onSaved();
  };

  return (
    <Panel
      title="Time limit for approved units"
      description="How long a unit stays held after you approve a reservation, while the customer applies online or visits the office."
    >
      <form onSubmit={save} className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <Input
            label="Days to become a tenant"
            type="number"
            min={1}
            max={MAX_APPROVED_DAYS}
            step={1}
            placeholder="No limit"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="w-48"
          />
          <Button type="submit" variant="primary" loading={saving} disabled={wanted === days}>
            Save
          </Button>
        </div>
        <p className="max-w-2xl text-sm text-kumo-subtle">
          {days === null
            ? "No time limit now: an approved unit stays held until the customer uses it or you free it. Leave this empty to keep it that way."
            : `The customer is reminded ${REMIND_DAYS} days before. If they don't apply in time, the unit becomes available again. Leave this empty for no limit.`}{" "}
          Units that are already approved get the full number of days from the day you turn this on or make it shorter.
        </p>
        {error && <Banner variant="error" description={error} />}
      </form>
    </Panel>
  );
}

function BringForm({ draft, onClose, onSaved }: { draft: Partial<BringItem>; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ title: draft.title ?? "", description: draft.description ?? "", requirements: draft.requirements ?? "" });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const save = async () => {
    setSaving(true);
    setError(null);
    const res: Result = await saveBringItemAction({ id: draft.id, ...form }).catch(() => ({ success: false as const, error: "Couldn't save it." }));
    setSaving(false);
    if (!res.success) return setError(res.error);
    toast.success(`${form.title.trim()} saved`);
    onSaved();
  };

  return (
    <AdminDialog
      open
      onClose={() => !saving && onClose()}
      size="lg"
      title={draft.id ? "Edit what to bring" : "Add what to bring"}
      description="Shown to customers whose unit is approved and who choose to visit the mall office."
      footer={
        <>
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={save}>
            Save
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
          description="One per line. Customers see them as a list."
          rows={4}
          maxLength={REQUIREMENTS_MAX}
          placeholder={"Bring the original and one photocopy\nValid for the current year"}
          value={form.requirements}
          onValueChange={(v) => set({ requirements: v })}
          className="w-full"
        />
        {error && (
          <p role="alert" className="text-sm text-kumo-danger">
            {error}
          </p>
        )}
      </div>
    </AdminDialog>
  );
}
