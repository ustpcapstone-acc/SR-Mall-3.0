import "server-only";
import type { Metadata } from "next";
import { getPublicViewConfigAction } from "@/app/actions/cms";
import { legalDocs, type LegalDoc } from "@/lib/legal";

/** A legal document filled in with the mall's current contact details. */
export async function loadLegalDoc(slug: LegalDoc["slug"]) {
  const config = (await getPublicViewConfigAction()) as Record<string, string | null | undefined> | null;
  const doc = legalDocs({
    name: config?.companyName || "SR Mall",
    email: config?.footerEmail || config?.contactEmail || "",
    address: config?.footerAddress || config?.contactAddress || "Jasaan, Misamis Oriental, Philippines",
  })[slug];
  return { doc, config };
}

export function legalMetadata(title: string, description: string): Metadata {
  return { title: `${title} | SR Mall`, description };
}
