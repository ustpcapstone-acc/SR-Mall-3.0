"use client";

import { Input } from "@cloudflare/kumo";
import { EditableSelect } from "@/components/editable-select";
import { SHOP_CATEGORIES } from "@/lib/shop-categories";
import type { StepErrors, TenantApplication } from "@/lib/tenant-onboarding";

export type BusinessDetails = Pick<TenantApplication, "companyName" | "shopName" | "category" | "phone" | "businessAddress">;

/** The business details of a tenant application: on Become a tenant, and on Home of a new tenant account. */
export function BusinessFields({
  value,
  errors,
  onChange,
}: {
  value: BusinessDetails;
  errors: StepErrors;
  onChange: (field: keyof BusinessDetails, value: string) => void;
}) {
  const text = (field: keyof BusinessDetails) => ({
    value: value[field],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange(field, e.target.value),
    error: errors[field],
    "aria-invalid": !!errors[field],
  });
  return (
    <>
      <Input label="Registered business name" description="As shown on your DTI or SEC registration." {...text("companyName")} />
      <Input label="Store name" description="The name shoppers will see in the mall directory." {...text("shopName")} />
      <EditableSelect
        label="Business category"
        placeholder="Choose or type a category"
        options={SHOP_CATEGORIES}
        value={value.category}
        onChange={(category) => onChange("category", category)}
        error={errors.category}
        className="w-full"
      />
      <Input label="Business phone" type="tel" autoComplete="tel" {...text("phone")} />
      <Input
        label="Business address"
        autoComplete="street-address"
        description="Your registered address, not the mall unit."
        {...text("businessAddress")}
      />
    </>
  );
}
