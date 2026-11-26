import { redirect } from "next/navigation";

// "Note a Phone Call" merged into Help & Repairs ▸ Ask for Help ▸ Tell a
// Problem as its "For someone who called" tab (user 2026-11-26).
export default function LogCallPage() {
  redirect("/resolve/report?for=call");
}
