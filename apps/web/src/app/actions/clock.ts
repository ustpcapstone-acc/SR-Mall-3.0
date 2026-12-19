"use server";

/**
 * System time for demos (lib/clock): the superuser sets a simulated date or
 * moves it forward, and every due date, overdue check, grace period and
 * reservation window follows. Back to real time undoes it.
 */
import { AccessDenied, requireSuperuser } from "@/lib/auth-server";
import { recordAudit } from "@/lib/audit-server";
import { saveClock, syncClock } from "@/lib/clock-server";
import { systemNow } from "@/lib/clock";
import { formatPHDateTime } from "@/lib/ph-date";

type Fail = { success: false; error: string };
export type ClockView = { enabled: boolean; offsetMs: number; now: string };

const missingTable = (e: unknown) => (e as { code?: string })?.code === "P2021";
const NOT_READY = "The system clock table isn't set up in the database yet.";

function fail(e: unknown, what: string): Fail {
  if (e instanceof AccessDenied) return { success: false, error: e.message };
  if (missingTable(e)) return { success: false, error: NOT_READY };
  console.error(`[CLOCK_${what}]`, e);
  return { success: false, error: "Couldn't change the system time. Please try again." };
}

const view = (c: { enabled: boolean; offsetMs: number }): ClockView => ({ ...c, now: systemNow().toISOString() });

/** Everyone: the clock the browser should use. */
export async function getClockAction(): Promise<ClockView> {
  return view(await syncClock());
}

/** Furthest a demo may travel either way. */
const MAX_YEARS = 5;

/**
 * Superuser: simulate time. `at` sets the date (ISO); `days` / `months` move
 * the current system time forward (or back with negative numbers).
 */
export async function setSimulatedTimeAction(input: { at?: string; days?: number; months?: number }): Promise<{ success: true; data: ClockView } | Fail> {
  try {
    const staff = await requireSuperuser();
    await syncClock(true);
    let target: Date;
    if (input.at) {
      target = new Date(input.at);
      if (Number.isNaN(target.getTime())) return { success: false, error: "Pick a valid date and time." };
    } else {
      target = systemNow();
      const days = Math.trunc(Number(input.days) || 0);
      const months = Math.trunc(Number(input.months) || 0);
      if (!days && !months) return { success: false, error: "Choose how far to move." };
      if (months) target.setMonth(target.getMonth() + months);
      if (days) target.setDate(target.getDate() + days);
    }
    const offsetMs = target.getTime() - Date.now();
    if (Math.abs(offsetMs) > MAX_YEARS * 366 * 86_400_000) {
      return { success: false, error: `Stay within ${MAX_YEARS} years of today.` };
    }
    await saveClock({ enabled: true, offsetMs }, staff.id);
    await recordAudit(staff.id, {
      area: "LEASES",
      action: "CHANGED",
      targetId: "system-clock",
      summary: `Set the simulated system time to ${formatPHDateTime(target)}`,
    });
    return { success: true, data: view({ enabled: true, offsetMs }) };
  } catch (e) {
    return fail(e, "SET");
  }
}

/** Superuser: back to real time. */
export async function backToRealTimeAction(): Promise<{ success: true; data: ClockView } | Fail> {
  try {
    const staff = await requireSuperuser();
    await saveClock({ enabled: false, offsetMs: 0 }, staff.id);
    await recordAudit(staff.id, { area: "LEASES", action: "CHANGED", targetId: "system-clock", summary: "Turned the system time back to real time" });
    return { success: true, data: view({ enabled: false, offsetMs: 0 }) };
  } catch (e) {
    return fail(e, "REAL");
  }
}

/**
 * Superuser, simulated time only: run the daily jobs now for the simulated
 * day (bill reminders and overdue notices, lease expiries, reservation
 * releases). In-app notices go out; emails are held (lib/clock-server runJob).
 */
export async function runDailyJobsAction(): Promise<{ success: true; data: Record<string, unknown> } | Fail> {
  try {
    await requireSuperuser();
    const clock = await syncClock(true);
    if (!clock.enabled) return { success: false, error: "Turn on simulated time first. In real time the jobs run on their own schedule." };
    const headers: Record<string, string> = {};
    if (process.env.CRON_SECRET) headers.authorization = `Bearer ${process.env.CRON_SECRET}`;
    const call = async (load: () => Promise<{ GET: (req: Request) => Promise<Response> }>) => {
      const { GET } = await load();
      const res = await GET(new Request("http://localhost/api/cron", { headers }));
      return res.json().catch(() => ({ success: res.ok }));
    };
    const reservations = await call(() => import("@/app/api/cron/process-reservations/route"));
    const leases = await call(() => import("@/app/api/cron/lease-expiries/route"));
    const billing = await call(() => import("@/app/api/cron/billing-reminders/route"));
    return { success: true, data: { reservations, leases, billing } };
  } catch (e) {
    return fail(e, "JOBS");
  }
}
