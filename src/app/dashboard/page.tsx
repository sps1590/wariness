import AuthGate from "@/components/AuthGate";
import Dashboard from "@/components/Dashboard";

export const metadata = { title: "Command Dashboard · BD-Sentinel AI" };

export default function DashboardPage() {
  return (
    <AuthGate>
      <Dashboard />
    </AuthGate>
  );
}
