"use client";

import { useState } from "react";
import { Button } from "@cloudflare/kumo";
import { CalendarBlank } from "@phosphor-icons/react";
import { useMyStaffAccess } from "@/lib/use-staff-access";
import { canOpen } from "@/lib/permissions";
import { PaymentLedgerDialog } from "./payment-ledger-dialog";

/**
 * Dashboard header button: who has paid each month, and any tenant's schedule.
 * Hidden from staff who can't open Tenant Monitoring.
 */
export function PaymentScheduleButton({ adminId }: { adminId?: string }) {
  const access = useMyStaffAccess();
  const allowed = !!access && canOpen(access, "/admindashboard/tenant-monitoring");
  const [open, setOpen] = useState(false);

  if (!allowed) return null;

  return (
    <>
      <Button variant="secondary" icon={<CalendarBlank />} onClick={() => setOpen(true)}>
        Payment schedule
      </Button>
      <PaymentLedgerDialog open={open} onOpenChange={setOpen} adminId={adminId} />
    </>
  );
}
