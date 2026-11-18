import { redirect } from "next/navigation";

// Stores ▸ Processing MOVED to Process ▸ Processing (user 2026-11-17, decision S2).
export default function Page() {
  redirect("/process/processing");
}
