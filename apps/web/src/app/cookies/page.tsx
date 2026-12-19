import { LegalView } from "@/components/legal-view";
import { legalMetadata, loadLegalDoc } from "@/lib/legal-server";

export const metadata = legalMetadata("Cookie Policy", "Every cookie and item of browser storage the SR Mall website uses, and how to choose.");
// The contact details come from Website Content.
export const dynamic = "force-dynamic";

export default async function Page() {
  const { doc, config } = await loadLegalDoc("cookies");
  return <LegalView doc={doc} config={config} />;
}
