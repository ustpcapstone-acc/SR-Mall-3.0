/** Server-only: keeps the proof that someone agreed to the Terms and Conditions. */
import type { Prisma } from "@prisma/client";
import { getLeaseSettings } from "@/lib/leasing-server";
import { rentTerms, type TermsContext } from "@/lib/terms";

/**
 * The row to save, minus the account id: who agreed, for what, and the wording
 * as it reads today. Rows are only ever added.
 */
export async function acceptanceData(
  who: { name: string | null; email: string },
  context: TermsContext,
  unitId: string | null = null,
): Promise<Omit<Prisma.TermsAcceptanceCreateInput, "userId">> {
  return {
    userName: who.name,
    userEmail: who.email,
    context,
    unitId,
    terms: rentTerms(await getLeaseSettings()),
  };
}
