import { LegalView } from "@/components/legal-view";
import { legalMetadata, loadLegalDoc } from "@/lib/legal-server";

export const metadata = legalMetadata("Terms of Use", "The rules for using the SR Mall website.");
// The contact details come from Website Content.
export const dynamic = "force-dynamic";

export default async function Page() {
  const { doc, config } = await loadLegalDoc("terms");
  return <LegalView doc={doc} config={config} />;
}
