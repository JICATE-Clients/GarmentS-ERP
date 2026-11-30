import type { ReactNode } from "react";
import { mayCreateChannels } from "@/lib/comms/channel-creators";
import { requirePermission } from "@/lib/auth/server";
import { isCommsMissing, listChannels, listMyConversations } from "@/lib/comms/service";
import { getWorkspace } from "@/lib/comms/workspace-service";
import { listMyCommunities } from "@/lib/comms/community-service";
import { isAdminRole, type Workspace } from "@/lib/comms/workspace";
import { getChannelPhotos, getUserPhotos } from "@/lib/comms/photos";
import { CommsShell } from "@/components/comms/comms-shell";
import { getMyFavorites } from "@/lib/favorites/service";
import { CommsNotInstalled } from "@/components/comms/comms-not-installed";
import { WorkspaceBar, WorkspaceDeactivated } from "@/components/comms/workspace-bar";

/**
 * Communication Hub frame (doc/slack.md/slack §4, 0737).
 *
 * `communication:view` is the ROUTE guard — the same permission that puts the
 * row in the sidebar and that every write RPC asks (comm_actor). It is not the
 * conversation guard: what a person reads inside is decided by membership in
 * the database, so a guessed conversation URL renders "not found", not a stream.
 *
 * Before 0737 is applied the hub says so instead of crashing; `children` is
 * not rendered then, so no page below reaches the missing functions.
 *
 * THE WORKSPACE (0750) is read once here. Before 0750 is applied it is null and
 * the hub works exactly as it did, without the workspace bar. A person a
 * workspace admin DEACTIVATED gets the reason instead of the hub — the database
 * already refuses them every read and write, so this is the explanation, not
 * the guard.
 */
export default async function CommsLayout({ children }: { children: ReactNode }) {
  /* EVERY READ STARTS AT ONCE (2026-11-28, "Pulse is slow"). This was three waits in a
     row — the permission check, then the list / workspace / communities, then photos /
     favourites / channel-creator — about five database trips end to end, and none of
     the later reads needs an earlier one's answer. They now all start together:
       - the permission check is the shell's `getAppUser`, shared per request, so it
         costs nothing extra here and gates the RENDER below exactly as before (no
         markup is returned until it passes; every read here goes through RLS or
         returns only shared photo URLs, so starting them early reveals nothing);
       - favourites alone need the user, so they chain off the check, not off the list.
     Each read keeps its own failure rule: the list's error still decides
     "Pulse not installed" vs. throw; the side reads never throw. */
  const userP = requirePermission("communication", "view");
  // 0775: null communities = the migration is not applied yet (community-service.ts).
  // Settled into a value so a failure here cannot become an unhandled rejection while
  // the permission check is still being awaited.
  const mainP = Promise.all([listMyConversations(), getWorkspace(), listMyCommunities()]).then(
    (v) => ({ ok: true as const, v }),
    (e: unknown) => ({ ok: false as const, e }),
  );
  // The Favourites strip atop the list (user 2026-11-13, option A) — the same list as
  // Home. getMyFavorites already answers a failed read with [].
  const sideP = Promise.all([
    getUserPhotos(),
    getChannelPhotos(),
    userP.then((u) => getMyFavorites(u)),
    mayCreateChannels(), // 0874: Super Admin, or switched on by one
    // The public channels to join, WITH the page (user 2026-11-30: the
    // "Public · join to take part" block came a second late and pushed Direct
    // messages down). Same filter as loadChannelsToFind; a failed read is null,
    // and the list then reads them itself as it always did.
    listChannels()
      .then((all) => all.filter((c) => !c.is_member && !c.is_archived && c.visibility === "public"))
      .catch(() => null),
  ]);
  const [, main, [photos, channelPhotos, favorites, canCreateChannel, joinChannels]] = await Promise.all([userP, mainP, sideP]);
  if (!main.ok) {
    if (isCommsMissing(main.e)) return <CommsNotInstalled />;
    throw main.e;
  }
  // No Threads section in the list since 2026-11-14 (user, "remove threads"),
  // so listMyThreads is no longer read here.
  const [chats, workspace, communities]: [
    Awaited<ReturnType<typeof listMyConversations>>,
    Workspace | null,
    Awaited<ReturnType<typeof listMyCommunities>>,
  ] = main.v;
  if (workspace?.my_status === "deactivated") return <WorkspaceDeactivated workspace={workspace} />;
  // `chats` feeds Pulse's list pane (comms-shell.tsx, "PULSE IS TWO PANES").
  // The workspace name bar is hidden (user 2026-11-02: remove the "RAAGAM"
  // strip); it only shows while the workspace is suspended, to carry the Paused pill.
  return (
    <CommsShell top={workspace?.status === "suspended" ? <WorkspaceBar workspace={workspace} /> : null} chats={chats} communities={communities} photos={photos} channelPhotos={channelPhotos} favorites={favorites} joinChannels={joinChannels} analytics={isAdminRole(workspace?.my_role)} canCreateChannel={canCreateChannel}>
      {children}
    </CommsShell>
  );
}
