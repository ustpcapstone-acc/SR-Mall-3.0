import { AdminShell } from "@/components/admin/admin-shell";
import { ResetPublicTheme } from "@/components/reset-public-theme";

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0f1117] font-sans selection:bg-primary selection:text-white flex">
      <ResetPublicTheme />
      <AdminShell>{children}</AdminShell>
    </div>
  );
}
