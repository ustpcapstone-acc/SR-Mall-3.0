import type { Metadata } from "next";
import { AccountShell } from "@/components/account/shell";

export const metadata: Metadata = { title: "My Account | SR Mall" };

export default function AccountLayout({ children }: { children: React.ReactNode }) {
  return <AccountShell>{children}</AccountShell>;
}
