import { redirect } from "next/navigation";

// "Give Out Jobs" merged into Help & Repairs ▸ My Jobs as its "Give out" tab
// (user 2026-11-26). Old links open that tab, keeping a sent Repair / IT side.
export default async function GiveOutJobsPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const { type } = await searchParams;
  if (type === "repair" || type === "it") redirect(`/resolve/inbox?view=give&type=${type}`);
  redirect("/resolve/inbox?view=give");
}
