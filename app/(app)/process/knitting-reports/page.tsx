import { GroupHub } from "@/components/shell/group-hub";

// Process ▸ Knitting Reports — sub-module hub (user 2026-11-19: each report its own child, not a
// dropdown). Cards and permission come from lib/nav/module-groups.ts, the registry the sidebar reads.
export default function Page() {
  return <GroupHub moduleHref="/process" slug="knitting-reports" />;
}
