"use client";

import { useState } from "react";
import { Banner, Button, Dialog, InputArea, Select } from "@cloudflare/kumo";
import { toast } from "sonner";
import { endLeaseAction, moveToHistoryAction } from "@/app/actions/leasing";
import { DialogHeader } from "@/components/leasing/shared";
import { useDraft } from "@/lib/drafts/use-draft";
import { DraftNote } from "@/components/drafts/draft-note";

export type EndTarget = {
  tenantId: string;
  shopName: string;
  /** The active leases staff can end here. None: the shop has no space and just moves to Tenant History. */
  leases: { id: string; unitId: string }[];
  /** All of the shop's active leases, when `leases` is only one of them. */
  activeCount?: number;
};

const ALL = "ALL";

/** End lease, the same window on Renewals and Tenant Monitoring. */
export function EndLeaseDialog({ target, onClose, onDone }: { target: EndTarget | null; onClose: () => void; onDone: () => void }) {
  return (
    <Dialog.Root open={!!target} onOpenChange={(o) => !o && onClose()}>
      <Dialog size="base" className="max-h-[90svh] w-[calc(100vw-1.5rem)] max-w-md overflow-y-auto p-5 sm:p-7">
        {target && <EndForm key={target.leases.map((l) => l.id).join() || target.tenantId} target={target} onDone={onDone} />}
      </Dialog>
    </Dialog.Root>
  );
}

function EndForm({ target, onDone }: { target: EndTarget; onDone: () => void }) {
  const { leases, shopName } = target;
  const [choice, setChoice] = useState(leases.length > 1 ? "" : (leases[0]?.id ?? ""));
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const draft = useDraft({
    form: "admin.end-lease",
    scope: [leases.length === 1 ? leases[0].id : target.tenantId],
    value: { reason },
    initial: { reason: "" },
    onRestore: (saved) => setReason(saved.reason),
  });

  const ending = choice === ALL ? leases : leases.filter((l) => l.id === choice);
  const leaves = !leases.length || (ending.length > 0 && ending.length >= (target.activeCount ?? leases.length));
  const units = ending.map((l) => `Unit ${l.unitId}`).join(", ");
  const items: Record<string, string> = { ...Object.fromEntries(leases.map((l) => [l.id, `Unit ${l.unitId}`])), [ALL]: `All ${leases.length} units` };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (leases.length && !ending.length) return setError("Choose the unit.");
    setSaving(true);
    setError(null);
    const res = await draft.send(async () => {
      if (!leases.length) return moveToHistoryAction(target.tenantId, reason);
      for (const l of ending) {
        const one = await endLeaseAction(l.id, reason);
        if (!one.success) return ending.length > 1 ? { ...one, error: `Unit ${l.unitId}: ${one.error}` } : one;
      }
      return { success: true as const };
    });
    setSaving(false);
    if (!res) return;
    if (!res.success) return setError(res.error);
    draft.clear();
    toast.success(
      [units && `Lease ended. ${units} ${ending.length === 1 ? "is" : "are"} available again.`, leaves && `${shopName} is now in Tenant History.`]
        .filter(Boolean)
        .join(" "),
    );
    onDone();
  };

  return (
    <>
      <DialogHeader
        title={!leases.length ? `Move ${shopName} to Tenant History?` : leases.length === 1 ? `End lease for Unit ${leases[0].unitId}?` : `End lease for ${shopName}?`}
        description={leases.length === 1 ? shopName : undefined}
      />
      <form onSubmit={submit} className="space-y-4">
        {error && <Banner variant="error" description={error} />}
        {leases.length > 1 && (
          <Select label="Unit" placeholder="Choose the unit" value={choice || null} items={items} onValueChange={(v) => setChoice((v as string) || "")} className="w-full">
            {[...leases.map((l) => l.id), ALL].map((id) => (
              <Select.Option key={id} value={id}>
                {items[id]}
              </Select.Option>
            ))}
          </Select>
        )}
        <ul className="list-disc space-y-1 pl-5 text-sm text-kumo-subtle">
          {!!leases.length && <li>{units || "The unit"} becomes available for other tenants.</li>}
          {leaves ? (
            <>
              <li>The shop is closed to customers and moves to Tenant History.</li>
              <li>Nothing is deleted. You can recover the shop from there.</li>
            </>
          ) : (
            <li>The shop stays open with its other units.</li>
          )}
        </ul>
        <InputArea label="Reason" description="The tenant will see this." value={reason} onValueChange={setReason} maxLength={500} required />
        <DraftNote draft={draft} />
        <div className="flex justify-end gap-2">
          <Dialog.Close render={(props) => <Button {...props} variant="secondary">Cancel</Button>} />
          <Button type="submit" variant="destructive" loading={saving}>
            {leases.length ? "End lease" : "Move to history"}
          </Button>
        </div>
      </form>
    </>
  );
}
