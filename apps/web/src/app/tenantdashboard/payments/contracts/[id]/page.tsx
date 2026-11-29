"use client";

import { use } from "react";
import { ContractPageView } from "@/components/leasing/contract-page";

export default function TenantContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <ContractPageView contractId={id} tenantView />;
}
