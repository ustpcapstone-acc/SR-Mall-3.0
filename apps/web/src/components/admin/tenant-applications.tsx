"use client";

import { useCallback, useEffect, useState } from "react";
import { Banner, Button, Dialog, InputArea, Loader } from "@cloudflare/kumo";
import { toast } from "sonner";
import {
  acceptTenantApplicationAction,
  listTenantApplicationsAction,
  rejectTenantApplicationAction,
  type TenantApplicationRow,
} from "@/app/actions/tenant";
import { DialogHeader } from "@/components/leasing/shared";
import { formatPHDate } from "@/lib/ph-date";
import { announceTodoChanged } from "@/lib/use-admin-todo";

/**
 * Tenant Applications page: customers who filled in Become a Tenant. Accept makes the
 * account a tenant account (not verified yet: it uploads its documents next);
 * Reject keeps it a customer account, with the reason.
 */
export function TenantApplications() {
  const [rows, setRows] = useState<TenantApplicationRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<TenantApplicationRow | null>(null);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let alive = true;
    listTenantApplicationsAction().then((res) => {
      if (!alive) return;
      if (res.success) {
        setError(null);
        setRows(res.data);
      } else setError(res.error);
    });
    return () => {
      alive = false;
    };
  }, [version]);

  const accept = async (r: TenantApplicationRow) => {
    setBusy(r.id);
    const res = await acceptTenantApplicationAction(r.id);
    setBusy(null);
    if (!res.success) return void toast.error(res.error || "Couldn't accept the application.");
    toast.success(`${r.shopName} is now a tenant account. It uploads its documents next, then you verify it in Tenant Monitoring.`);
    announceTodoChanged();
    reload();
  };

  return (
    <section className="space-y-6">
      <header>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-kumo-default">
          Tenant applications{rows?.length ? ` (${rows.length})` : ""}
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-kumo-subtle">
          Customers who want to become tenants. Accept to make the account a tenant account. It is not verified until it
          uploads its documents and you verify it in Tenant Monitoring.
        </p>
      </header>
      {error ? (
        <Banner variant="error" description={error} />
      ) : !rows ? (
        <div className="flex justify-center py-20">
          <Loader />
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-kumo-line bg-kumo-base p-8 text-center text-sm text-kumo-subtle">
          No applications waiting.
        </p>
      ) : (
      <ul className="divide-y divide-kumo-line rounded-xl border border-kumo-line bg-kumo-base">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <div className="min-w-0 space-y-0.5">
              <p className="font-medium text-kumo-default">{r.shopName}</p>
              <p className="text-sm text-kumo-subtle">
                {[r.companyName, r.category].filter(Boolean).join(", ")}
              </p>
              <p className="text-sm text-kumo-subtle">
                {[r.ownerName, r.ownerEmail, r.phone].filter(Boolean).join(", ")}
              </p>
              {r.businessAddress && <p className="text-sm text-kumo-subtle">{r.businessAddress}</p>}
              {r.approvedUnit && (
                <p className="text-sm text-kumo-default">Unit {r.approvedUnit} is held for them (approved reservation)</p>
              )}
              <p className="text-xs text-kumo-subtle">Sent {formatPHDate(r.sentAt)}</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => setRejecting(r)}>
                Reject
              </Button>
              <Button size="sm" variant="primary" loading={busy === r.id} disabled={!!busy && busy !== r.id} onClick={() => accept(r)}>
                Accept
              </Button>
            </div>
          </li>
        ))}
      </ul>
      )}

      <Dialog.Root open={!!rejecting} onOpenChange={(o) => !o && setRejecting(null)}>
        <Dialog size="lg" className="w-[calc(100vw-1.5rem)] max-w-lg p-5 sm:p-6">
          {rejecting && (
            <RejectForm
              key={rejecting.id}
              row={rejecting}
              onDone={() => {
                setRejecting(null);
                announceTodoChanged();
                reload();
              }}
            />
          )}
        </Dialog>
      </Dialog.Root>
    </section>
  );
}

function RejectForm({ row, onDone }: { row: TenantApplicationRow; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    const res = await rejectTenantApplicationAction(row.id, reason);
    setSaving(false);
    if (!res.success) return setError(res.error || "Couldn't reject the application.");
    toast.success("Application rejected. The applicant was told why.");
    onDone();
  };

  return (
    <div className="space-y-4">
      <DialogHeader title={`Reject ${row.shopName}?`} description="The account stays a customer account. The applicant sees the reason and can apply again." />
      <InputArea
        label="Reason"
        rows={3}
        maxLength={1000}
        value={reason}
        onValueChange={setReason}
        className="w-full"
      />
      {error && <p className="text-sm text-kumo-danger">{error}</p>}
      <div className="flex justify-end gap-2">
        <Dialog.Close render={(props) => <Button {...props} variant="secondary">Cancel</Button>} />
        <Button variant="secondary-destructive" loading={saving} disabled={!reason.trim()} onClick={save}>
          Reject application
        </Button>
      </div>
    </div>
  );
}
