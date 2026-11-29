"use client";

/**
 * One lease's contracts. Everyone allowed can download them; staff with Leasing
 * also make them, upload the signed copy and cancel a wrong one.
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Banner, Button, Input, InputArea, Loader, Select } from "@cloudflare/kumo";
import { CalendarCheck, DownloadSimple, Eye, FileText, UploadSimple } from "@phosphor-icons/react";
import { toast } from "sonner";
import { AdminDialog } from "@/components/admin/page-kit";
import { StatusText, todayPH } from "@/components/leasing/shared";
import {
  cancelContractAction,
  createContractAction,
  getSignedContractLinkAction,
  listContractsAction,
  saveSignedContractAction,
  type ContractList,
  type ContractRow,
} from "@/app/actions/contracts";
import { CONTRACT_FOLDER, CONTRACT_STATUS_LABEL, contractHref, periodText, type ContractStatus } from "@/lib/contracts";
import { downloadContractPdf } from "@/lib/contract-pdf";
import { TERM_CHOICES, addMonths, peso } from "@/lib/leasing";
import { formatPHDate, phDayStart } from "@/lib/ph-date";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const FILE_TYPES = ["application/pdf", "image/jpeg", "image/png"];

/** The colour StatusText gives each contract status. */
const TONE: Record<ContractStatus, string> = {
  WAITING: "PENDING",
  UPCOMING: "UPCOMING",
  ACTIVE: "ACTIVE",
  ENDING: "PENDING",
  ENDED: "ENDED",
  CANCELLED: "CANCELLED",
};

export function ContractStatusText({ status }: { status: ContractStatus }) {
  return <StatusText status={TONE[status]} label={CONTRACT_STATUS_LABEL[status]} />;
}

const TERM_ITEMS = Object.fromEntries(TERM_CHOICES.map((n) => [String(n), `${n} month${n === 1 ? "" : "s"}`]));

/** The length and deposit staff choose for a new contract. */
export function ContractTermFields({
  months,
  deposit,
  onMonths,
  onDeposit,
}: {
  months: string;
  deposit: string;
  onMonths: (value: string) => void;
  onDeposit: (value: string) => void;
}) {
  return (
    <>
      <Select label="Contract length" value={months} items={TERM_ITEMS} onValueChange={(v) => onMonths((v as string) || "12")} className="w-full">
        {Object.entries(TERM_ITEMS).map(([key, text]) => (
          <Select.Option key={key} value={key}>
            {text}
          </Select.Option>
        ))}
      </Select>
      <Input
        label="Security deposit (PHP)"
        description="Use 0 if there is none."
        type="number"
        min={0}
        step="0.01"
        value={deposit}
        onChange={(e) => onDeposit(e.target.value)}
        required
      />
    </>
  );
}

export function ContractButton({
  leaseId,
  label = "Contract",
  size = "sm",
  onChanged,
}: {
  leaseId: string;
  label?: string;
  size?: "sm" | "base";
  /** Something was made, signed or cancelled. */
  onChanged?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size={size} variant="secondary" icon={<FileText />} onClick={() => setOpen(true)}>
        {label}
      </Button>
      {open && <ContractDialog leaseId={leaseId} onClose={() => setOpen(false)} onChanged={onChanged} />}
    </>
  );
}

type Step = { kind: "list" } | { kind: "new" } | { kind: "upload" | "cancel"; contract: ContractRow };

function ContractDialog({ leaseId, onClose, onChanged }: { leaseId: string; onClose: () => void; onChanged?: () => void }) {
  const [data, setData] = useState<ContractList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: "list" });

  // Raised after a change, so the list is read again.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let alive = true;
    listContractsAction(leaseId)
      .then((res) => {
        if (!alive) return;
        setError(res.success ? null : res.error);
        if (res.success) setData(res.data);
      })
      .catch(() => alive && setError("Couldn't load the contracts. Check your connection and try again."));
    return () => {
      alive = false;
    };
  }, [leaseId, version]);

  const done = (message: string) => {
    toast.success(message);
    setStep({ kind: "list" });
    setVersion((v) => v + 1);
    onChanged?.();
  };
  const back = () => setStep({ kind: "list" });

  return (
    <AdminDialog
      open
      onClose={onClose}
      size="lg"
      title={data ? `Contract for Unit ${data.lease.unitId}` : "Contract"}
      description={data?.lease.shopName}
    >
      {error && <Banner variant="error" description={error} />}
      {!data ? (
        !error && (
          <div className="flex justify-center py-10">
            <Loader />
          </div>
        )
      ) : step.kind === "new" ? (
        <NewContractForm data={data} onBack={back} onDone={() => done("Contract made. The tenant was told to sign it.")} />
      ) : step.kind === "upload" ? (
        <UploadForm contract={step.contract} onBack={back} onDone={() => done("Signed copy saved.")} />
      ) : step.kind === "cancel" ? (
        <CancelForm contract={step.contract} onBack={back} onDone={() => done("Contract cancelled.")} />
      ) : (
        <div className="space-y-4">
          {data.tenantView && (
            <p className="text-sm text-kumo-subtle">
              Download the contract, sign it at the mall office, and the office uploads the signed copy here.
            </p>
          )}
          {data.rows.length === 0 ? (
            <p className="rounded-lg border border-kumo-line p-4 text-sm text-kumo-subtle">
              {data.tenantView ? "No contract yet. The mall office will make one." : "No contract for this lease yet."}
            </p>
          ) : (
            <ul className="space-y-3">
              {data.rows.map((contract) => (
                <ContractCard
                  key={contract.id}
                  contract={contract}
                  canManage={data.canManage}
                  scheduleHref={data.canViewSchedule ? contractHref(contract.id, data.tenantView) : undefined}
                  onUpload={() => setStep({ kind: "upload", contract })}
                  onCancel={() => setStep({ kind: "cancel", contract })}
                />
              ))}
            </ul>
          )}
          {data.canManage && data.lease.active && (
            <div className="flex justify-end">
              <Button variant="primary" onClick={() => setStep({ kind: "new" })}>
                {data.rows.some((c) => c.status !== "CANCELLED") ? "Make the next contract" : "Make a contract"}
              </Button>
            </div>
          )}
        </div>
      )}
    </AdminDialog>
  );
}

export function ContractCard({
  contract: c,
  canManage,
  scheduleHref,
  onUpload,
  onCancel,
}: {
  contract: ContractRow;
  canManage: boolean;
  /** Left out on the contract's own page. */
  scheduleHref?: string;
  onUpload: () => void;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState<"pdf" | "signed" | null>(null);
  const router = useRouter();
  const cancelled = c.status === "CANCELLED";

  const download = async () => {
    setBusy("pdf");
    try {
      await downloadContractPdf(c);
    } catch (e) {
      console.error("Contract PDF error:", e);
      toast.error("Couldn't create the contract PDF. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  const viewSigned = async () => {
    // Opened right away, so the browser doesn't block it as a pop-up.
    const tab = window.open("", "_blank");
    setBusy("signed");
    try {
      const res = await getSignedContractLinkAction(c.id);
      if (!res.success) {
        tab?.close();
        toast.error(res.error);
      } else if (tab) {
        tab.opener = null;
        tab.location.href = res.url;
      } else {
        window.location.href = res.url;
      }
    } catch {
      tab?.close();
      toast.error("Couldn't open the signed copy. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <li className="space-y-3 rounded-lg border border-kumo-line p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-kumo-default">{periodText(c.startDate, c.endDate)}</p>
          <p className="text-sm text-kumo-subtle wrap-anywhere">{c.contractNumber}</p>
        </div>
        <ContractStatusText status={c.status} />
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-kumo-subtle">Monthly rent</dt>
          <dd className="text-kumo-default">{peso(c.monthlyRent)}</dd>
        </div>
        <div>
          <dt className="text-kumo-subtle">Security deposit</dt>
          <dd className="text-kumo-default">{c.deposit ? peso(c.deposit) : "None"}</dd>
        </div>
        <div>
          <dt className="text-kumo-subtle">Signed</dt>
          <dd className="text-kumo-default">{c.signedOn ? formatPHDate(c.signedOn) : "Not yet"}</dd>
        </div>
      </dl>
      {c.cancelReason && <p className="text-sm text-kumo-subtle wrap-anywhere">Cancelled: {c.cancelReason}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {canManage && !cancelled && (
          <Button size="sm" variant="secondary-destructive" className="mr-auto" onClick={onCancel}>
            Cancel contract
          </Button>
        )}
        {scheduleHref && (
          <Button size="sm" variant="secondary" icon={<CalendarCheck />} onClick={() => router.push(scheduleHref)}>
            View schedule
          </Button>
        )}
        <Button size="sm" variant="secondary" icon={<DownloadSimple />} loading={busy === "pdf"} onClick={download}>
          Download PDF
        </Button>
        {c.signedOn && (
          <Button size="sm" variant="secondary" icon={<Eye />} loading={busy === "signed"} onClick={viewSigned}>
            View signed copy
          </Button>
        )}
        {canManage && !cancelled && (
          <Button size="sm" variant={c.signedOn ? "secondary" : "primary"} icon={<UploadSimple />} onClick={onUpload}>
            {c.signedOn ? "Replace signed copy" : "Upload signed copy"}
          </Button>
        )}
      </div>
    </li>
  );
}

type StepProps = { onBack: () => void; onDone: () => void };

/** Runs one change, keeping its error on screen. */
function useSend(onDone: () => void) {
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const send = async (work: () => Promise<{ success: true } | { success: false; error: string }>) => {
    setSaving(true);
    setError(null);
    try {
      const res = await work();
      if (res.success) onDone();
      else setError(res.error);
    } catch (e) {
      console.error("Contract change failed:", e);
      setError("Couldn't save. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };
  return { error, setError, saving, send };
}

function FormButtons({ saving, label, onBack, destructive }: { saving: boolean; label: string; onBack: () => void; destructive?: boolean }) {
  return (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="secondary" disabled={saving} onClick={onBack}>
        Back
      </Button>
      <Button type="submit" variant={destructive ? "destructive" : "primary"} loading={saving}>
        {label}
      </Button>
    </div>
  );
}

function NewContractForm({ data, onBack, onDone }: StepProps & { data: ContractList }) {
  const [startOn, setStartOn] = useState(data.nextStart);
  const [months, setMonths] = useState("12");
  const [rent, setRent] = useState(String(data.lease.monthlyRent));
  const [deposit, setDeposit] = useState(String(data.lease.monthlyRent));
  const { error, saving, send } = useSend(onDone);
  const lastDay = /^\d{4}-\d{2}-\d{2}$/.test(startOn) ? new Date(addMonths(phDayStart(startOn), Number(months)).getTime() - 86400000) : null;

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void send(() =>
          createContractAction(data.lease.id, {
            startOn,
            months: Number(months),
            monthlyRent: Number(rent),
            deposit: deposit === "" ? NaN : Number(deposit),
          }),
        );
      }}
    >
      {error && <Banner variant="error" description={error} />}
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Input label="Contract starts" type="date" value={startOn} onChange={(e) => setStartOn(e.target.value)} required />
        <Input label="Monthly rent (PHP)" type="number" min={1} step="0.01" value={rent} onChange={(e) => setRent(e.target.value)} required />
        <ContractTermFields months={months} deposit={deposit} onMonths={setMonths} onDeposit={setDeposit} />
      </div>
      {lastDay && <p className="text-sm text-kumo-subtle">The last day covered is {formatPHDate(lastDay)}.</p>}
      {Number(rent) > 0 && Number(rent) !== data.lease.monthlyRent && (
        <Banner
          variant="error"
          description={`Bills still use the lease rent, ${peso(data.lease.monthlyRent)} a month. When this contract starts, change the monthly rent under Renewals, Edit.`}
        />
      )}
      <p className="text-sm text-kumo-subtle">Making a contract does not change the rent already billed or the paid-through date.</p>
      <FormButtons saving={saving} label="Make contract" onBack={onBack} />
    </form>
  );
}

export function UploadForm({ contract, onBack, onDone }: StepProps & { contract: ContractRow }) {
  const [file, setFile] = useState<File | null>(null);
  const [signedOn, setSignedOn] = useState(todayPH());
  const { error, setError, saving, send } = useSend(onDone);

  const pick = (picked: File | undefined) => {
    if (!picked) return;
    if (!FILE_TYPES.includes(picked.type)) return setError("Choose a PDF, JPG or PNG file.");
    if (picked.size > MAX_FILE_BYTES) return setError("The file must be 10 MB or smaller.");
    setError(null);
    setFile(picked);
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!file) return setError("Choose the signed copy first.");
        void send(async () => {
          const { getCloudStorageProvider } = await import("@/lib/cloud-storage");
          const stored = await getCloudStorageProvider().uploadFile(file, CONTRACT_FOLDER);
          return saveSignedContractAction(contract.id, { url: stored.url, storageKey: stored.key, signedOn });
        });
      }}
    >
      <p className="text-sm text-kumo-default">
        {contract.contractNumber}, {periodText(contract.startDate, contract.endDate)}
      </p>
      {error && <Banner variant="error" description={error} />}
      <div className="space-y-2">
        <p className="text-sm font-medium text-kumo-default">Signed copy (PDF, JPG or PNG, up to 10 MB)</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="secondary" icon={<UploadSimple />} disabled={saving} onClick={() => document.getElementById("contract-file")?.click()}>
            {file ? "Choose another file" : "Choose file"}
          </Button>
          {file && <span className="text-sm text-kumo-subtle wrap-anywhere">{file.name}</span>}
        </div>
        <input
          id="contract-file"
          type="file"
          accept={FILE_TYPES.join(",")}
          className="hidden"
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      <Input label="Signed on" type="date" max={todayPH()} value={signedOn} onChange={(e) => setSignedOn(e.target.value)} required />
      <FormButtons saving={saving} label="Save signed copy" onBack={onBack} />
    </form>
  );
}

export function CancelForm({ contract, onBack, onDone }: StepProps & { contract: ContractRow }) {
  const [reason, setReason] = useState("");
  const { error, saving, send } = useSend(onDone);
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void send(() => cancelContractAction(contract.id, reason));
      }}
    >
      <p className="text-sm text-kumo-default">
        Cancel {contract.contractNumber}, {periodText(contract.startDate, contract.endDate)}? Use this for a contract made by
        mistake. It stays on record, and the lease itself does not change.
      </p>
      {error && <Banner variant="error" description={error} />}
      <InputArea label="Reason" description="The tenant will see this." value={reason} onValueChange={setReason} maxLength={500} required />
      <FormButtons saving={saving} label="Cancel contract" onBack={onBack} destructive />
    </form>
  );
}
