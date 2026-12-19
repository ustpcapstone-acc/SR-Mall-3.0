/**
 * Server-only: the Terms of Use and Privacy Policy agreement asked for at
 * every sign-in and sign-up (lib/legal TERMS_VERSION). One TermsAcceptance
 * row per account and version is kept as proof, not one per sign-in.
 */
import { prisma } from "@srmall/database";
import { TERMS_VERSION } from "@/lib/legal";

export const SITE_TERMS_CONTEXT = "SITE_TERMS";
export const SITE_TERMS_ERROR = "Please agree to the Terms of Use and Privacy Policy to continue.";
export const SITE_TERMS_STALE = "The Terms of Use or Privacy Policy changed. Please reload the page, read them and agree again.";

/** Null when the agreement sent with a sign-in is the current one; else the message to show. */
export function siteTermsProblem(accepted: unknown): string | null {
  if (!accepted) return SITE_TERMS_ERROR;
  return accepted === TERMS_VERSION ? null : SITE_TERMS_STALE;
}

/** Saves the proof once per account and version. Never blocks a sign-in that already passed. */
export async function recordSiteTerms(user: { id: string; name: string | null; email: string }, how: "SIGN_UP" | "SIGN_IN" | "GOOGLE") {
  try {
    const done = await prisma.termsAcceptance.findFirst({
      where: { userId: user.id, context: SITE_TERMS_CONTEXT, terms: { path: ["version"], equals: TERMS_VERSION } },
      select: { id: true },
    });
    if (done) return;
    await prisma.termsAcceptance.create({
      data: {
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        context: SITE_TERMS_CONTEXT,
        terms: { version: TERMS_VERSION, documents: ["/terms", "/privacy"], how },
      },
    });
  } catch (e) {
    console.error("[SITE_TERMS]", e);
  }
}
