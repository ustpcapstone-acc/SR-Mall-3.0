"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Dialog } from "@cloudflare/kumo";
import { ArrowRight, Money } from "@phosphor-icons/react";
import { useMyStaffAccess } from "@/lib/use-staff-access";
import { DialogHeader } from "@/components/leasing/shared";
import { canOpen } from "@/lib/permissions";

/*
 * Payments are recorded on different pages depending on what the money is for.
 * This one button asks that question and takes staff to the right place, so
 * nobody has to remember which page does what.
 */
const CHOICES = [
  {
    key: "renewal",
    title: "A tenant is paying to renew their lease",
    how: "On Renewals, choose the lease and press Record payment.",
    href: "/admindashboard/renewals",
  },
  {
    key: "request",
    title: "A tenant is paying for a new space",
    how: "On Rent Requests, open the request and press Approve and send e-invoice.",
    href: "/admindashboard/rent-requests",
  },
  {
    key: "bill",
    title: "A tenant is paying an unpaid bill",
    how: "On Tenant Monitoring, open the tenant, go to the Payments tab and press Record payment on the bill.",
    href: "/admindashboard/tenant-monitoring",
  },
  {
    key: "slip",
    title: "A tenant sent a payment proof",
    how: "On Tenant Monitoring, open a tenant marked Verifying. On the Payments tab, press Check and approve, then approve or reject the proof.",
    href: "/admindashboard/tenant-monitoring?payment=verifying",
  },
] as const;

export function RecordPaymentGuide({
  onShowTenants,
  onUnpaidBill,
}: {
  /** On Tenant Monitoring itself: filter the list instead of navigating. */
  onShowTenants?: (onlyVerifying: boolean) => void;
  /** On Payments itself: bills are paid from the list on that page. */
  onUnpaidBill?: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const access = useMyStaffAccess();

  // Only offer the pages this staff role can open.
  const choices = access ? CHOICES.filter((c) => canOpen(access, c.href.split("?")[0])) : [];
  if (!choices.length) return null;

  const go = (c: (typeof CHOICES)[number]) => {
    setOpen(false);
    if (onUnpaidBill && (c.key === "bill" || c.key === "slip")) onUnpaidBill();
    else if (onShowTenants && (c.key === "bill" || c.key === "slip")) onShowTenants(c.key === "slip");
    else router.push(c.href);
  };

  return (
    <>
      <Button variant="secondary" icon={<Money />} onClick={() => setOpen(true)}>
        Record a payment
      </Button>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog className="max-h-[90svh] w-[calc(100vw-1.5rem)] max-w-lg overflow-y-auto p-5 sm:p-7">
          <DialogHeader title="Record a payment" description="What is the payment for?" />
          <ul className="space-y-2">
            {choices.map((c) => (
              <li key={c.key}>
                <button
                  type="button"
                  onClick={() => go(c)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-kumo-line bg-kumo-base p-4 text-left hover:border-primary focus:outline-hidden focus-visible:ring-4 focus-visible:ring-primary/30"
                >
                  <span>
                    <span className="block text-sm font-semibold text-kumo-default">{c.title}</span>
                    <span className="mt-0.5 block text-sm text-kumo-subtle">
                      {onUnpaidBill && c.key === "bill"
                        ? "Find it under Unpaid bills on this page and press Record payment."
                        : onUnpaidBill && c.key === "slip"
                          ? "Under Unpaid bills, choose Proof sent and press Check and approve."
                          : c.how}
                    </span>
                  </span>
                  <ArrowRight size={16} className="shrink-0 text-kumo-subtle" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </Dialog>
      </Dialog.Root>
    </>
  );
}
