/**
 * Server side of the system clock (lib/clock): loads the stored setting into
 * this server's copy. Cheap to call often; it reads the database at most once
 * every few seconds. Until the SystemClock table exists the clock is real time.
 */
import { prisma } from "@srmall/database";
import { applyClock, clockState, type ClockState } from "@/lib/clock";
import { emailsHeld, holdEmails } from "@/lib/email-hold";

const FRESH_MS = 3000;
let loadedAt = 0;
let loading: Promise<void> | null = null;

const missingTable = (e: unknown) => (e as { code?: string })?.code === "P2021";

async function load() {
  try {
    const row = await prisma.systemClock.findUnique({ where: { id: "main" } });
    applyClock({ enabled: !!row?.enabled, offsetMs: row?.offsetMs ?? 0 });
  } catch (e) {
    if (!missingTable(e)) console.error("[CLOCK]", e);
    applyClock({ enabled: false, offsetMs: 0 });
  }
  loadedAt = Date.now();
}

/** Brings this server's clock up to date (at most every few seconds). */
export async function syncClock(force = false): Promise<ClockState> {
  if (force || Date.now() - loadedAt > FRESH_MS) {
    loading ??= load().finally(() => (loading = null));
    await loading;
  }
  return clockState();
}

/** Saves the clock and applies it here at once. */
export async function saveClock(next: ClockState, byId: string) {
  const data = { enabled: next.enabled, offsetMs: next.enabled ? Math.round(next.offsetMs) : 0, updatedById: byId };
  await prisma.systemClock.upsert({ where: { id: "main" }, create: { id: "main", ...data }, update: data });
  applyClock(data);
  loadedAt = Date.now();
}

/**
 * A scheduled job: runs on the system clock, and while it is simulated holds
 * the job's emails (in-app notices still go out).
 */
export async function runJob<T>(fn: () => Promise<T>): Promise<T> {
  const clock = await syncClock(true);
  return clock.enabled && !emailsHeld() ? holdEmails(fn) : fn();
}

/**
 * Vercel's nightly runs are skipped while the clock is simulated: on the live
 * database the jobs end leases and release units, so on a demo date they run
 * only when the superuser presses "Run today's jobs".
 */
export async function skipWhileSimulated(req: Request): Promise<Response | null> {
  const fromScheduler = (req.headers.get("user-agent") || "").toLowerCase().includes("vercel-cron");
  if (!fromScheduler || !(await syncClock(true)).enabled) return null;
  return Response.json({ success: true, skipped: "The system time is simulated; scheduled jobs wait until it is back to real time." });
}
