import AuthGate from "@/components/AuthGate";
import CameraView from "@/components/CameraView";

export default function Home() {
  return (
    <AuthGate>
      <CameraView />
    </AuthGate>
  );
}
