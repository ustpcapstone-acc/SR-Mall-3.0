import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Sales and promos | SR Mall",
  description: "Sales and promos running now at SR Mall shops.",
};

export default function SalesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
