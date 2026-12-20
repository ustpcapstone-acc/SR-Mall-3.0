import { AccountSettings } from "@/components/account/account-settings";

export default function AccountSettingsPage() {
  return (
    <div className="mx-auto w-full max-w-7xl p-4 sm:p-8">
      <AccountSettings inDashboard />
    </div>
  );
}
