import { redirect } from "next/navigation";

type Search = { type?: string; from?: string; to?: string };

// "People" merged into Help & Repairs ▸ See Progress ▸ Reports as its People
// tab (user 2026-11-26). Old links open that tab, keeping a sent side and
// date range.
export default async function ResolvePeoplePage({ searchParams }: { searchParams: Promise<Search> }) {
  const { type, from, to } = await searchParams;
  if (!type && !from && !to) redirect("/resolve/analytics?view=people");
  const qs = new URLSearchParams({ view: "people" });
  if (type) qs.set("type", type);
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  redirect(`/resolve/analytics?${qs.toString()}`);
}
