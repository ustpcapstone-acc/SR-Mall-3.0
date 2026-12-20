"use client";

/**
 * The browser side of the system clock (lib/clock): keeps this tab on the
 * same time as the server, shows a bar on every page while time is simulated,
 * and gives the superuser the System time controls (admin navbar).
 */
import { Fragment, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Banner, Button, Input } from "@cloudflare/kumo";
import { Clock } from "@phosphor-icons/react";
import { toast } from "sonner";
import { backToRealTimeAction, getClockAction, runDailyJobsAction, setSimulatedTimeAction, type ClockView } from "@/app/actions/clock";
import { applyClock, clockState, systemNow } from "@/lib/clock";
import { formatPHDateTime, toPHDateInput } from "@/lib/ph-date";
import { useAuth } from "@/app/providers";
import { useMyStaffAccess } from "@/lib/use-staff-access";
import { AdminDialog } from "@/components/admin/page-kit";

/* ---------- this tab's copy of the clock ---------- */

let simulated = false;
/** Goes up when the clock jumps, so what is on screen is worked out again. */
let jumps = 0;
const SAVED = "srmall_clock";
/** A smaller difference is only network delay, not a new date. */
const JUMP_MS = 60_000;

// The last known clock, so a page opened on a demo date starts on that date
// instead of showing today's figures until the server answers.
if (typeof window !== "undefined") {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED) ?? "null");
    if (saved?.enabled && Number.isFinite(saved.offsetMs)) applyClock({ enabled: true, offsetMs: saved.offsetMs });
  } catch {
    // Storage is off: the server's answer sets the clock a moment later.
  }
}

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** Applies what the server said. The offset is measured against this device's clock, so a wrong device clock doesn't matter. */
function take(view: ClockView) {
  const offsetMs = view.enabled ? new Date(view.now).getTime() - Date.now() : 0;
  const before = clockState();
  const jumped = before.enabled !== view.enabled || Math.abs(before.offsetMs - offsetMs) > JUMP_MS;
  applyClock({ enabled: view.enabled, offsetMs });
  try {
    if (view.enabled) localStorage.setItem(SAVED, JSON.stringify({ enabled: true, offsetMs }));
    else localStorage.removeItem(SAVED);
  } catch {
    // Only the head start on the next page is lost.
  }
  if (jumped) jumps++;
  if (jumped || simulated !== view.enabled) {
    simulated = view.enabled;
    listeners.forEach((fn) => fn());
  }
}

/** The pages. They start again when the date jumps, so every figure and status follows it. */
export function ClockPages({ children }: { children: ReactNode }) {
  const key = useSyncExternalStore(subscribe, () => jumps, () => 0);
  return <Fragment key={key}>{children}</Fragment>;
}

const useSimulated = () => useSyncExternalStore(subscribe, () => simulated, () => false);

const POLL_MS = 60_000;

/** Mounted once in the root layout. */
export function ClockSync() {
  useEffect(() => {
    let alive = true;
    const load = () =>
      getClockAction()
        .then((v) => alive && take(v))
        .catch(() => {});
    load();
    const timer = setInterval(load, POLL_MS);
    const onFocus = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, []);
  return <SimulatedTimeBar />;
}

/** The simulated time, ticking. */
function useSystemTimeText(on: boolean) {
  const [text, setText] = useState("");
  useEffect(() => {
    if (!on) return;
    const tick = () => setText(formatPHDateTime(systemNow()));
    tick();
    const t = setInterval(tick, 15_000);
    return () => clearInterval(t);
  }, [on]);
  return text;
}

/** After a change every figure on the page has to be worked out again. */
const reloadSoon = () => setTimeout(() => window.location.reload(), 600);

function SimulatedTimeBar() {
  const on = useSimulated();
  const text = useSystemTimeText(on);
  const { user } = useAuth();
  if (!on) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-0 z-[1500] flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-amber-700 bg-amber-300 px-3 py-1.5 text-center text-sm text-amber-950"
    >
      <Clock size={16} weight="bold" aria-hidden />
      <span>
        <b>Simulated time: {text}</b>. Due dates, overdue bills and reminders follow this date, not today.
      </span>
      {user?.role === "ADMIN" && <BackToRealTime />}
    </div>
  );
}

function BackToRealTime() {
  const access = useMyStaffAccess();
  const [busy, setBusy] = useState(false);
  if (!access?.isSuperuser) return null;
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const res = await backToRealTimeAction();
        if (!res.success) {
          setBusy(false);
          return void toast.error(res.error);
        }
        take(res.data);
        toast.success("Back to real time");
        reloadSoon();
      }}
      className="cursor-pointer font-semibold underline underline-offset-2 disabled:opacity-60"
    >
      Back to real time
    </button>
  );
}

/* ---------- admin navbar: System time ---------- */

const pad = (n: number) => String(n).padStart(2, "0");
/** "YYYY-MM-DDTHH:mm" in Philippine time, for the date and time field. */
function phInputValue(d: Date) {
  const ph = new Date(d.getTime() + 8 * 3600_000);
  return `${ph.getUTCFullYear()}-${pad(ph.getUTCMonth() + 1)}-${pad(ph.getUTCDate())}T${pad(ph.getUTCHours())}:${pad(ph.getUTCMinutes())}`;
}

export function SystemTimeButton() {
  const access = useMyStaffAccess();
  const on = useSimulated();
  const [open, setOpen] = useState(false);
  if (!access?.isSuperuser) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={on ? "System time (simulated)" : "System time"}
        aria-label={on ? "System time, simulated" : "System time"}
        className={
          on
            ? "flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-amber-700 bg-amber-300 p-2.5 text-amber-950 transition-all hover:bg-amber-200 active:scale-95"
            : "group flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-kumo-line bg-kumo-recessed p-2.5 text-kumo-subtle transition-all hover:bg-kumo-base hover:text-primary hover:shadow-xs active:scale-95"
        }
      >
        <Clock size={18} weight={on ? "bold" : "regular"} />
        <span className="hidden text-sm font-medium lg:inline">{on ? "Simulated" : "System time"}</span>
      </button>
      <AdminDialog open={open} onClose={() => setOpen(false)} title="System time" description="Move the system's date for a demo">
        {open && <SystemTimePanel />}
      </AdminDialog>
    </>
  );
}

function SystemTimePanel() {
  const on = useSimulated();
  const text = useSystemTimeText(true);
  const [at, setAt] = useState(() => phInputValue(systemNow()));
  const [busy, setBusy] = useState<string | null>(null);
  const [jobs, setJobs] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<{ success: true; data: ClockView } | { success: false; error: string }>, done: string) => {
    setBusy(key);
    const res = await fn();
    if (!res.success) {
      setBusy(null);
      return void toast.error(res.error);
    }
    take(res.data);
    toast.success(done);
    reloadSoon();
  };

  const shift = (label: string, input: { days?: number; months?: number }) =>
    run(label, () => setSimulatedTimeAction(input), `Moved forward ${label}`);

  return (
    <div className="space-y-5">
      <div className="rounded-lg bg-kumo-recessed p-4">
        <p className="text-sm text-kumo-subtle">{on ? "Simulated time" : "Real time"}</p>
        <p className="text-xl font-semibold text-kumo-default">{text}</p>
        <p className="mt-1 text-sm text-kumo-subtle">
          {on
            ? "Everyone using the system sees this date: bills past their due date show as overdue, grace periods and reservation windows count from it."
            : "The system uses the real date. Simulate a date to show what happens when bills come due."}
        </p>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-semibold text-kumo-default">Fast forward</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" loading={busy === "1 day"} disabled={!!busy} onClick={() => shift("1 day", { days: 1 })}>
            +1 day
          </Button>
          <Button variant="secondary" loading={busy === "1 week"} disabled={!!busy} onClick={() => shift("1 week", { days: 7 })}>
            +1 week
          </Button>
          <Button variant="secondary" loading={busy === "1 month"} disabled={!!busy} onClick={() => shift("1 month", { months: 1 })}>
            +1 month
          </Button>
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-semibold text-kumo-default">Jump to a date</p>
        <div className="flex flex-wrap items-end gap-2">
          <Input
            type="datetime-local"
            aria-label="Simulated date and time (Philippine time)"
            value={at}
            onChange={(e) => setAt(e.target.value)}
            className="min-w-56"
          />
          <Button
            variant="primary"
            loading={busy === "set"}
            disabled={!!busy || !at}
            onClick={() => run("set", () => setSimulatedTimeAction({ at: `${at}:00+08:00` }), "Simulated time set")}
          >
            Set
          </Button>
        </div>
        <p className="text-xs text-kumo-subtle">Philippine time. Simulated time keeps ticking from the moment you set.</p>
      </div>

      {on && (
        <div className="space-y-2 border-t border-kumo-line pt-4">
          <p className="text-sm font-semibold text-kumo-default">Today&apos;s jobs</p>
          <p className="text-sm text-kumo-subtle">
            Runs the daily jobs now for {toPHDateInput(systemNow())}: bill reminders and overdue notices, lease expiries, and
            reservations past their window. These are real changes and going back to real time does not undo them. In-app notices go out; <b>emails are held</b> while time is simulated.
          </p>
          <Button
            variant="secondary"
            loading={busy === "jobs"}
            disabled={!!busy}
            onClick={async () => {
              setBusy("jobs");
              const res = await runDailyJobsAction();
              setBusy(null);
              if (!res.success) return void toast.error(res.error);
              setJobs("Done. Open the pages again to see the results.");
              toast.success("Today's jobs ran");
            }}
          >
            Run today&apos;s jobs
          </Button>
          {jobs && <Banner variant="default" description={jobs} />}
        </div>
      )}

      <div className="flex justify-end border-t border-kumo-line pt-4">
        <Button
          variant={on ? "primary" : "secondary"}
          loading={busy === "real"}
          disabled={!!busy || !on}
          onClick={() => run("real", backToRealTimeAction, "Back to real time")}
        >
          Back to real time
        </Button>
      </div>
    </div>
  );
}
