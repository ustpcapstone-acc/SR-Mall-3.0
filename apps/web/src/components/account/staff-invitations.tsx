"use client";

/** A customer's waiting staff invitations on My Account, with Accept and Decline. */
import { useState } from "react";
import { Button } from "@cloudflare/kumo";
import { toast } from "sonner";
import { confirmAction } from "@/components/confirm-dialog";
import { acceptStaffInvitationAction, declineStaffInvitationAction } from "@/app/actions/staff-invitations";
import type { StaffInvite } from "@/app/actions/customer";
import { formatPHDate } from "@/lib/ph-date";

type Joined = Extract<Awaited<ReturnType<typeof acceptStaffInvitationAction>>, { success: true }>;

export function StaffInvitations({
  invitations,
  onAccepted,
  onDeclined,
}: {
  invitations: StaffInvite[];
  onAccepted: (joined: Joined) => void;
  onDeclined: (id: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!invitations.length) return null;

  const accept = async (invite: StaffInvite) => {
    const ok = await confirmAction({
      title: `Join ${invite.shopName} as ${invite.roleName}?`,
      description:
        "Your account becomes a store staff account. You sign in as a tenant with the same email and password, and the customer account pages close until the job ends.",
      confirmLabel: "Accept invitation",
      destructive: false,
    });
    if (!ok) return;
    setBusy(invite.id);
    const res = await acceptStaffInvitationAction(invite.id).catch(() => ({
      success: false as const,
      error: "Couldn't accept it. Check your connection.",
    }));
    setBusy(null);
    if (!res.success) return toast.error(res.error);
    onAccepted(res);
  };

  const decline = async (invite: StaffInvite) => {
    setBusy(invite.id);
    const res = await declineStaffInvitationAction(invite.id).catch(() => ({
      success: false as const,
      error: "Couldn't decline it. Check your connection.",
    }));
    setBusy(null);
    if (!res.success) return toast.error(res.error);
    toast.success("Invitation declined.");
    onDeclined(invite.id);
  };

  return (
    <section className="space-y-3" aria-label="Staff invitations">
      <h2 className="text-lg font-semibold text-kumo-default">Staff invitations</h2>
      <ul className="space-y-3">
        {invitations.map((invite) => (
          <li key={invite.id} className="flex flex-col gap-4 rounded-xl border border-kumo-line bg-kumo-base p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="font-semibold text-kumo-default wrap-anywhere">
                {invite.shopName} invited you to work as {invite.roleName}
              </p>
              <p className="text-sm text-kumo-subtle">
                Unit {invite.unitId}. Can open: {invite.sections.join(", ") || "notifications"}. Answer by{" "}
                {formatPHDate(invite.expiresAt)}.
              </p>
              <p className="text-sm text-kumo-subtle">Nothing changes on your account unless you accept.</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button variant="secondary" disabled={!!busy} onClick={() => void decline(invite)}>
                Decline
              </Button>
              <Button variant="primary" loading={busy === invite.id} disabled={!!busy} onClick={() => void accept(invite)}>
                Accept
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
