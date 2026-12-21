"use client";

import { useState } from "react";
import { Banner, Button, Checkbox } from "@cloudflare/kumo";
import { toast } from "sonner";
import { saveMyBusinessDetailsAction } from "@/app/actions/tenant-onboarding";
import { RentalTerms } from "@/components/rental-terms";
import { BusinessFields, type BusinessDetails } from "@/components/tenant/business-fields";
import { checkBusiness, type StepErrors } from "@/lib/tenant-onboarding";
import { TERMS_ERROR } from "@/lib/terms";

/** Home of an account the mall office made a tenant: the business step of "Become a tenant". */
export function BusinessDetailsForm({ start, onSaved }: { start: BusinessDetails; onSaved: () => void }) {
  const [form, setForm] = useState(start);
  const [errors, setErrors] = useState<StepErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [termsAgreed, setTermsAgreed] = useState(false);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = checkBusiness(form);
    setErrors(found);
    if (Object.keys(found).length) return setError("Please fix the highlighted fields.");
    if (!agreed) return setError("Confirm that these details are accurate.");
    if (!termsAgreed) return setError(TERMS_ERROR);
    setSaving(true);
    setError(null);
    try {
      const res = await saveMyBusinessDetailsAction(form, termsAgreed);
      if (res.success) {
        toast.success("Business details saved. Upload your documents next.");
        return onSaved();
      }
      setErrors(res.fieldErrors ?? {});
      setError(res.error);
    } catch {
      setError("Couldn't save your details. Check your connection.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {error && <Banner variant="error" description={error} />}
      <BusinessFields
        value={form}
        errors={errors}
        onChange={(field, value) => {
          setForm((f) => ({ ...f, [field]: value }));
          setErrors((er) => ({ ...er, [field]: undefined }));
        }}
      />
      <Checkbox
        label="I confirm these details are accurate and belong to my business."
        checked={agreed}
        onCheckedChange={(v) => setAgreed(v === true)}
      />
      <RentalTerms agreed={termsAgreed} onAgreedChange={setTermsAgreed} />
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={saving}>
          Save and continue
        </Button>
      </div>
    </form>
  );
}
