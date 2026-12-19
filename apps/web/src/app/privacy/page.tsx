import { LegalView } from "@/components/legal-view";
import { legalMetadata, loadLegalDoc } from "@/lib/legal-server";

export const metadata = legalMetadata("Privacy Policy", "How SR Mall collects, uses, keeps and protects your personal data, and your rights.");
// The contact details come from Website Content.
export const dynamic = "force-dynamic";

export default async function Page() {
  const { doc, config } = await loadLegalDoc("privacy");
  return <LegalView doc={doc} config={config} />;
}
