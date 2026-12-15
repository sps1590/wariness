import AuthGate from "@/components/AuthGate";
import CommandCenter from "@/components/command/CommandCenter";

export const metadata = { title: "Command Center · BD-Sentinel AI" };

export default function CommandPage() {
  return (
    <AuthGate require="admin">
      <CommandCenter />
    </AuthGate>
  );
}
