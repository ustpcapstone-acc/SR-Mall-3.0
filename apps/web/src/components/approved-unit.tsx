"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Dialog } from "@cloudflare/kumo";
import { getApprovedUnitAction, type ApprovedUnit } from "@/app/actions/approved-unit";
import { useAuth } from "@/app/providers";
import { DialogHeader } from "@/components/leasing/shared";
import { ReservationStepper } from "@/components/reservation-stepper";
import { isPermit } from "@/lib/approved-unit";
import { formatPHDate } from "@/lib/ph-date";
import { requirementLines } from "@/lib/required-documents";
import { useAutoRefresh } from "@/lib/use-auto-refresh";

/** The signed-in customer's approved unit, or null (also while loading). */
export function useApprovedUnit() {
  const { user, authReady } = useAuth();
  const id = authReady ? user?.id : undefined;
  const [found, setFound] = useState<{ user: string; unit: ApprovedUnit | null } | null>(null);
  const load = useCallback(async () => {
    if (!id) return;
    const unit = await getApprovedUnitAction();
    setFound({ user: id, unit });
  }, [id]);
  useEffect(() => {
    // A failed read is tried again by the refresh below.
    void Promise.resolve().then(load).catch(() => {});
  }, [load]);
  // The office may approve, or change the list, while this page is open.
  useAutoRefresh(load, !!id);
  return found && found.user === id ? found.unit : null;
}

/** After the office approves a reservation: two ways to turn the unit into a shop. */
export function ApprovedUnitPanel({ className = "" }: { className?: string }) {
  const unit = useApprovedUnit();
  const router = useRouter();
  const [officeOpen, setOfficeOpen] = useState(false);
  if (!unit) return null;

  return (
    <section
      aria-labelledby="approved-unit"
      className={`space-y-5 rounded-xl border border-kumo-line bg-kumo-base p-5 sm:p-6 ${className}`}
    >
      <div>
        <h2 id="approved-unit" className="text-xl font-semibold text-kumo-default">
          Unit {unit.unitId} is approved for you
        </h2>
        <p className="mt-1 text-sm text-kumo-subtle">
          {unit.applied
            ? `Your tenant application was sent. Unit ${unit.unitId} stays held for you and becomes your shop's unit once the mall office verifies your account.`
            : "The unit is held for you. To open your shop there, make this account a tenant account. Choose one way."}
        </p>
        {!unit.applied && unit.until && (
          <p className="mt-2 text-sm font-medium text-kumo-default">
            Do this by {formatPHDate(unit.until)}. After that, Unit {unit.unitId} becomes available to others.
          </p>
        )}
      </div>
      <ReservationStepper current={4} />
      {!unit.applied && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col rounded-lg border border-kumo-line p-4">
            <h3 className="font-semibold text-kumo-default">Apply online</h3>
            <p className="mb-4 mt-1 text-sm text-kumo-subtle">
              Fill in your business details here. Unit {unit.unitId} is added to your application, so you don&apos;t choose
              a unit again. You upload your documents after the office accepts it.
            </p>
            <Button variant="primary" className="mt-auto w-full justify-center" onClick={() => router.push("/become-a-tenant")}>
              Become a tenant
            </Button>
          </div>
          <div className="flex flex-col rounded-lg border border-kumo-line p-4">
            <h3 className="font-semibold text-kumo-default">Go to the mall office</h3>
            <p className="mb-4 mt-1 text-sm text-kumo-subtle">
              Bring your documents to the SR Mall admin office. The staff make your account a tenant account and add Unit{" "}
              {unit.unitId} to it.
            </p>
            <Button variant="secondary" className="mt-auto w-full justify-center" onClick={() => setOfficeOpen(true)}>
              See what to bring
            </Button>
          </div>
        </div>
      )}
      <Dialog.Root open={officeOpen} onOpenChange={setOfficeOpen}>
        <Dialog size="lg" className="max-h-[90svh] w-[calc(100vw-1.5rem)] max-w-xl overflow-y-auto p-5 sm:p-7">
          <OfficeVisit unit={unit} />
        </Dialog>
      </Dialog.Root>
    </section>
  );
}

function OfficeVisit({ unit }: { unit: ApprovedUnit }) {
  const { address, phone, email, hours } = unit.office;
  const details = [
    { label: "Address", value: address },
    { label: "Mall hours", value: hours.join("\n") },
    { label: "Phone", value: phone },
    { label: "Email", value: email },
  ].filter((d) => d.value);
  return (
    <>
      <DialogHeader
        title="What to bring to the mall office"
        description={`To make your account a tenant account for Unit ${unit.unitId}`}
      />
      <div className="space-y-6">
        <ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
          {unit.documents.map((d) => (
            <li key={d.id} className="px-4 py-3">
              <p className="text-sm font-medium text-kumo-default">{d.title}</p>
              {d.description && <p className="text-sm text-kumo-subtle">{d.description}</p>}
              {d.requirements && (
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-kumo-subtle">
                  {requirementLines(d.requirements).map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              )}
              {unit.permitOnFile && isPermit(d.title) && (
                <p className="mt-1 text-sm text-kumo-subtle">The office has the copy you sent with your reservation. Bring the original too.</p>
              )}
            </li>
          ))}
          <li className="px-4 py-3">
            <p className="text-sm font-medium text-kumo-default">The email of this account</p>
            <p className="text-sm text-kumo-subtle">
              The staff use it to find your account and Unit {unit.unitId}. Your password stays the same.
            </p>
          </li>
        </ul>
        <p className="text-sm text-kumo-subtle">
          Your lease starts when you pay the first rent at the office. Ask the staff for the amount before you go.
        </p>
        {details.length > 0 && (
          <dl className="space-y-2">
            {details.map(({ label, value }) => (
              <div key={label} className="grid gap-0.5 sm:grid-cols-3 sm:gap-4">
                <dt className="text-sm text-kumo-subtle">{label}</dt>
                <dd className="whitespace-pre-line break-words text-sm text-kumo-default sm:col-span-2">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="flex justify-end">
          <Dialog.Close render={(props) => <Button {...props} variant="primary">Done</Button>} />
        </div>
      </div>
    </>
  );
}
