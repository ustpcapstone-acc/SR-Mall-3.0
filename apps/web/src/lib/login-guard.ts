/**
 * Server only: what stands between a sign-in request and the password check
 * (a limit on repeated tries, then Google's "I'm not a robot" check, reCAPTCHA
 * v2), and the limits on password reset codes.
 *
 * Tries are kept in the database ("LoginAttempt"), so the limit holds across
 * restarts and server instances. It is read and written with plain SQL.
 */
import { randomUUID } from "crypto";
import { headers } from "next/headers";
import { prisma } from "@srmall/database";
import {
  CAPTCHA_MESSAGES,
  CHECK_LIMITS,
  CODE_LIMITS,
  LOGIN_LIMITS,
  LOGIN_WINDOW_MINUTES,
  SEND_LIMITS,
  tooManyChecks,
  tooManyCodes,
  tooManyRequests,
  tooManyTries,
} from "@/lib/login-limits";

const VERIFY_URL = "https://www.google.com/recaptcha/api/siteverify";

/** The visitor's network address, as the host in front of the app reports it. */
async function clientAddress() {
  const h = await headers();
  const first = (name: string) => h.get(name)?.split(",")[0]?.trim() || null;
  // Only trust a header the platform sets itself: a visitor can send any other.
  const address = process.env.VERCEL
    ? (first("x-real-ip") ?? first("x-forwarded-for"))
    : (first("cf-connecting-ip") ?? first("x-real-ip") ?? first("x-forwarded-for"));
  return address?.slice(0, 64) ?? null;
}

type Counts = {
  pair: number;
  email: number;
  address: number;
  pairSeconds: number | null;
  emailSeconds: number | null;
  addressSeconds: number | null;
};

/**
 * What a try is. The first three count against the email and the address; OTHER
 * (no robot check, Google) counts against the address only.
 */
type Kind = "PASSWORD" | "CODE" | "SEND" | "CHECK" | "OTHER";

/**
 * Notes a try before anything is checked, so tries sent all at once count each
 * other. A refused try is not kept, so waiting always ends the pause.
 */
async function startTry(
  email: string | null,
  address: string | null,
  kind: Kind = "PASSWORD",
  limits: typeof LOGIN_LIMITS = LOGIN_LIMITS,
) {
  const id = randomUUID();
  try {
    await prisma.$executeRawUnsafe(
      `DELETE FROM "LoginAttempt" WHERE "createdAt" < (now() AT TIME ZONE 'UTC') - interval '1 day'`,
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "LoginAttempt" ("id", "email", "address", "kind") VALUES ($1, $2, $3, $4)`,
      id,
      email,
      address,
      email === null ? "OTHER" : kind,
    );
    // "Seconds" is how long until the oldest counted try is too old to count.
    const wait = (filter: string) =>
      `ceil(extract(epoch FROM min("createdAt") FILTER (WHERE ${filter}) + interval '${LOGIN_WINDOW_MINUTES} minutes' - (now() AT TIME ZONE 'UTC')))::int`;
    // `kind` is one of the names above, never anything a visitor typed.
    const pair = `"email" = $1 AND "address" = $2 AND "kind" = '${kind}'`;
    const byEmail = `"email" = $1 AND "kind" = '${kind}'`;
    // Email checks have their own address count, so they never pause sign-ins.
    const byAddress = `"address" = $2 AND "kind" ${kind === "CHECK" ? "=" : "<>"} 'CHECK'`;
    const [counts] = await prisma.$queryRawUnsafe<Counts[]>(
      `SELECT count(*) FILTER (WHERE ${pair})::int AS "pair",
              count(*) FILTER (WHERE ${byEmail})::int AS "email",
              count(*) FILTER (WHERE ${byAddress})::int AS "address",
              ${wait(pair)} AS "pairSeconds",
              ${wait(byEmail)} AS "emailSeconds",
              ${wait(byAddress)} AS "addressSeconds"
         FROM "LoginAttempt"
        WHERE "createdAt" > (now() AT TIME ZONE 'UTC') - interval '${LOGIN_WINDOW_MINUTES} minutes'
          AND ("email" = $1 OR "address" = $2)`,
      email,
      address,
    );
    const over = (
      [
        [counts.pair, limits.emailAndAddress, counts.pairSeconds],
        [counts.email, limits.email, counts.emailSeconds],
        [counts.address, limits.address, counts.addressSeconds],
      ] as const
    ).filter(([count, limit]) => count > limit);
    if (over.length) {
      await removeTry(id);
      const seconds = Math.max(...over.map(([, , s]) => s ?? LOGIN_WINDOW_MINUTES * 60));
      return { blocked: Math.min(LOGIN_WINDOW_MINUTES, Math.max(1, Math.ceil(seconds / 60))) } as const;
    }
    const lastForEmail = counts.email === limits.email;
    const lastTry = lastForEmail || counts.pair === limits.emailAndAddress;
    return { blocked: null, counted: true, id, lastTry, lastForEmail } as const;
  } catch (e) {
    // The caller decides whether it may go on without a count.
    console.error("[LOGIN_LIMIT] couldn't count the try:", e);
    return { blocked: null, counted: false, id: null, lastTry: false, lastForEmail: false } as const;
  }
}

async function removeTry(id: string) {
  await prisma.$executeRawUnsafe(`DELETE FROM "LoginAttempt" WHERE "id" = $1`, id);
}

/** Housekeeping after a try: a failure here must not stop the sign-in. */
async function quietly(work: () => Promise<unknown>) {
  try {
    await work();
  } catch (e) {
    console.error("[LOGIN_LIMIT]", e);
  }
}

let warned = false;

/** Null when Google confirms the checkbox; otherwise what to tell the visitor. */
async function checkCaptcha(token: unknown, address: string | null): Promise<string | null> {
  const secret = process.env.RECAPTCHA_SECRET_KEY;
  const siteKey = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY;
  if (!secret || !siteKey) {
    // On this PC, sign-in keeps working until the keys are added.
    if (process.env.NODE_ENV !== "production") {
      if (!warned) console.warn("[RECAPTCHA] Keys are not set, so sign-in is not asking \"I'm not a robot\" (development only).");
      warned = true;
      return null;
    }
    console.error("[RECAPTCHA] Set NEXT_PUBLIC_RECAPTCHA_SITE_KEY and RECAPTCHA_SECRET_KEY. Password sign-in is refused until then.");
    return CAPTCHA_MESSAGES.notSetUp;
  }
  if (typeof token !== "string" || !token || token.length > 4096) return CAPTCHA_MESSAGES.missing;
  try {
    const response = await fetch(VERIFY_URL, {
      method: "POST",
      body: new URLSearchParams({ secret, response: token, ...(address && { remoteip: address }) }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`siteverify answered ${response.status}`);
    const result = (await response.json()) as { success?: boolean; "error-codes"?: string[] };
    if (result.success === true) return null;
    // A wrong secret key is a setup mistake the owner needs to see.
    if (result["error-codes"]?.some((code) => code.includes("secret"))) console.error("[RECAPTCHA] Google refused the secret key.");
    return CAPTCHA_MESSAGES.failed;
  } catch (e) {
    console.error("[RECAPTCHA] couldn't verify:", e);
    return CAPTCHA_MESSAGES.unreachable;
  }
}

/**
 * Run before a password is looked at. `passed` is called once the password is
 * right, and forgets the earlier wrong tries from this visitor.
 */
export async function guardPasswordSignIn(email: string, captchaToken: unknown) {
  const address = await clientAddress();
  const key = email.slice(0, 200);
  const attempt = await startTry(key, address);
  if (attempt.blocked !== null) return { ok: false as const, error: tooManyTries(attempt.blocked) };

  const problem = await checkCaptcha(captchaToken, address);
  if (problem) {
    // No password was tried: it counts against the address, never against the account.
    const { id } = attempt;
    if (id) await quietly(() => prisma.$executeRawUnsafe(`UPDATE "LoginAttempt" SET "kind" = 'OTHER' WHERE "id" = $1`, id));
    return { ok: false as const, error: problem };
  }
  return {
    ok: true as const,
    /** If this try is wrong, further ones are paused. */
    lastTry: attempt.lastTry,
    passed: () =>
      quietly(() =>
        prisma.$executeRawUnsafe(
          `DELETE FROM "LoginAttempt" WHERE "email" = $1 AND "address" IS NOT DISTINCT FROM $2 AND "kind" IN ('PASSWORD', 'OTHER')`,
          key,
          address,
        ),
      ),
  };
}

const CANT_COUNT = "Couldn't check that right now. Please try again in a few minutes.";

/**
 * Run before a password reset code is compared. The code is the only thing that
 * protects the account here, so nothing is compared when tries can't be counted.
 */
export async function guardResetCode(email: string) {
  const address = await clientAddress();
  const key = email.slice(0, 200);
  const attempt = await startTry(key, address, "CODE", CODE_LIMITS);
  if (attempt.blocked !== null) return { ok: false as const, error: tooManyCodes(attempt.blocked) };
  if (!attempt.counted) return { ok: false as const, error: CANT_COUNT };
  return {
    ok: true as const,
    /** A wrong code now means the codes sent to this email should stop working. */
    lastForEmail: attempt.lastForEmail,
    passed: () =>
      quietly(() =>
        prisma.$executeRawUnsafe(
          `DELETE FROM "LoginAttempt" WHERE "email" = $1 AND "address" IS NOT DISTINCT FROM $2 AND "kind" = 'CODE'`,
          key,
          address,
        ),
      ),
  };
}

/** Run before a reset code is made and emailed. Every request counts. */
export async function guardResetRequest(email: string) {
  const attempt = await startTry(email.slice(0, 200), await clientAddress(), "SEND", SEND_LIMITS);
  if (attempt.blocked !== null) return { ok: false as const, error: tooManyRequests(attempt.blocked) };
  if (!attempt.counted) return { ok: false as const, error: CANT_COUNT };
  return { ok: true as const };
}

/** Run before a public form says whether an email already has an account. */
export async function guardEmailCheck(email: string) {
  const attempt = await startTry(email.slice(0, 200), await clientAddress(), "CHECK", CHECK_LIMITS);
  if (attempt.blocked !== null) return { ok: false as const, error: tooManyChecks(attempt.blocked) };
  return { ok: true as const };
}

/** Google already checks for robots, so this only limits refused tries from one address. */
export async function guardGoogleSignIn() {
  const attempt = await startTry(null, await clientAddress());
  if (attempt.blocked !== null) return { ok: false as const, error: tooManyTries(attempt.blocked) };
  const { id } = attempt;
  return { ok: true as const, passed: async () => void (id && (await quietly(() => removeTry(id)))) };
}
