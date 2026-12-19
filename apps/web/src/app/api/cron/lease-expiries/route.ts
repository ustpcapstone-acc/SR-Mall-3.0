import { NextResponse } from "next/server";
import { skipDuplicateCron } from "@/lib/cron-guard";
import { runJob, skipWhileSimulated } from "@/lib/clock-server";
import { runRenewalSweep } from "@/lib/leasing-server";
import { runPermitReminders } from "@/lib/permit-reminders";
import { runWeeklyDigest } from "@/lib/weekly-digest";
import { processExpiredEventBookingsAction } from "@/app/actions/inquiry";
import { systemNow } from "@/lib/clock";

/**
 * Daily leasing sweep (Vercel cron, see vercel.json).
 *
 * Renewals: reminders before each lease's due date, the due-day notice,
 * grace-period notices and, once grace runs out, removal from the space. The
 * schedule (reminder days, grace days, final warning) is set by staff on the
 * Renewals page; the rules live in lib/leasing.ts and lib/leasing-server.ts.
 *
 * Because this removes tenants, it only runs for Vercel's cron (or anyone
 * holding CRON_SECRET) when that variable is set.
 */
async function handle(req: Request) {
  const skip = skipDuplicateCron(req);
  if (skip) return skip;
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    const today = systemNow();
    const renewals = await runRenewalSweep(today);

    // 72-hour auto-rejection sweep, event bookings
    // that sat in PENDING for 3+ days flip to REJECTED through the same
    // actions the admin buttons use (identical notification behaviour).
    // Run daily here so the rule holds even if nobody opens a dashboard;
    // the admin list fetches and /api/cron/process-reservations run it too.
    const eventBookings = await processExpiredEventBookingsAction();

    // Business permits tenants uploaded: remind before and when they end.
    const permits = await runPermitReminders(today).catch((e) => {
      console.error("Permit reminders error:", e);
      return null;
    });

    // Monday → also publish the weekly operations digest (opt-in, default off).
    // Keeps the project on two cron entries, which fits Vercel's hobby tier.
    let digest = null;
    if (today.getDay() === 1) {
      digest = await runWeeklyDigest();
    }

    return NextResponse.json({
      success: true,
      renewals,
      permits,
      autoRejected: {
        eventBookings: eventBookings.rejected,
      },
      digest,
    });
  } catch (error) {
    console.error("Leasing cron error:", error);
    return NextResponse.json(
      { success: false, error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

// On the system clock; while it is simulated the job's emails are held (lib/clock-server).
export async function GET(req: Request) {
  const waiting = await skipWhileSimulated(req);
  if (waiting) return waiting;
  return runJob(() => handle(req));
}
