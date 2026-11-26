import { redirect } from "next/navigation";

type Search = { from?: string; to?: string };

// "IT Staff Scores" merged into Resolve ▸ See Progress ▸ People (user
// 2026-11-25), and People into Reports' People tab (user 2026-11-26). Old
// links open that tab on its IT side, keeping a sent date range.
export default async function DeskPerformancePage({ searchParams }: { searchParams: Promise<Search> }) {
  const { from, to } = await searchParams;
  if (!from && !to) redirect("/resolve/analytics?view=people&type=it");
  const qs = new URLSearchParams();
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  redirect(`/resolve/analytics?view=people&type=it&${qs.toString()}`);
}
