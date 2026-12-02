import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { getAppUser } from "@/lib/auth/server";

/**
 * WHO MAY CREATE A CHANNEL — AND A SECTION (0874, user 2026-11-20, artifact
 * "Who can create channels", options A + S1).
 *
 * A Super Admin always may; anyone else only when a Super Admin has switched
 * them on (Administration ▸ Users ▸ person ▸ "Can create channels & sections",
 * stored in `comm_channel_creators`). `communication:create` and the Messages
 * workspace owner / admin role no longer open it — `comm_create_channel`
 * refuses them too, so this is the screen's half of a rule the database holds.
 *
 * A Role Preview shows the ROLE, so a previewing Super Admin is answered as
 * the role would be: no.
 *
 * Before 0874 is applied the RPC is missing — answer "Super Admin only", the
 * strict reading, never the old open one.
 */
export const mayCreateChannels = cache(async (): Promise<boolean> => {
  const user = await getAppUser();
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  if (user.realIsSuperAdmin) return false; // previewing a role
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("comm_may_create_channel");
  if (error) return false;
  return data === true;
});

/** The people a Super Admin has switched on — for the Users screen. Empty when unreadable. */
export async function listChannelCreators(): Promise<string[]> {
  const supabase = await createClient();
  // unbounded-read: exempt -- the handful of people a Super Admin switched on by hand; it never nears 1000
  const { data, error } = await supabase.from("comm_channel_creators").select("user_id");
  if (error) return [];
  return ((data ?? []) as { user_id: string }[]).map((r) => r.user_id);
}
