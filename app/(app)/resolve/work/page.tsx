import { redirect } from "next/navigation";

// The "Do the Work" hub (user 2026-11-26): Give Out Jobs and Note a Phone Call
// became tabs, leaving only My Jobs, which is now a plain sidebar row.
export default function Page() {
  redirect("/resolve/inbox");
}
