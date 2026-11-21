import { requirePermission } from "@/lib/auth/server";
import { mayCreateChannels } from "@/lib/comms/channel-creators";
import { discoverChannels } from "@/lib/comms/channel-service";
import { isCommsMissing } from "@/lib/comms/service";
import { ChannelBrowser } from "@/components/comms/channel-browser";
import { CommsNotInstalled } from "@/components/comms/comms-not-installed";

/**
 * Channel discovery (0751). The first page of active channels comes with the
 * route; search, the Archived filter and "Load more" go through
 * `comm_discover_channels()`. A channel may be created only by a Super Admin
 * or someone a Super Admin switched on (0874, `mayCreateChannels`) — the same
 * test `comm_create_channel` makes. `?create=1` opens the create sheet
 * (the sidebar's "New channel"); without the switch it opens nothing.
 */
export default async function ChannelsPage({ searchParams }: { searchParams: Promise<{ create?: string }> }) {
  await requirePermission("communication", "view");
  let loaded;
  try {
    loaded = await Promise.all([discoverChannels(null, "active", 0), mayCreateChannels(), searchParams]);
  } catch (e) {
    // Discovery is 0751's; until it is applied the page says so (0737's rule).
    if (isCommsMissing(e)) return <CommsNotInstalled migrations={["supabase/migrations/0751_comms_channel_management.sql"]} />;
    throw e;
  }
  const [first, canCreate, sp] = loaded;
  return (
    <ChannelBrowser
      key={sp.create ?? ""}
      initial={first.rows}
      initialTotal={first.total}
      canCreate={canCreate}
      openCreate={sp.create === "1"}
    />
  );
}
