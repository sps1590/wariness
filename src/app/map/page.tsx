import { redirect } from "next/navigation";

/** The Phase 1 map was replaced by the command dashboard. Old links keep working. */
export default function MapPage() {
  redirect("/dashboard");
}
