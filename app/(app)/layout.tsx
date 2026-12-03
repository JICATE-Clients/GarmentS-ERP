import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/server";
import { getCurrentLocation } from "@/lib/auth/location";
import { listPreviewableRoles } from "@/lib/auth/role-simulation";
import { PermissionProvider } from "@/lib/auth/permission-context";
import { LocationProvider } from "@/lib/auth/location-context";
import { Sidebar } from "@/components/shell/sidebar";
import { Topbar } from "@/components/shell/topbar";
import { RolePreviewBanner } from "@/components/shell/role-preview-banner";
import { WorkspaceTabsBar } from "@/components/shell/workspace-tabs-bar";
import { MobileNav } from "@/components/shell/mobile-nav";
import { PushPrompt } from "@/components/pwa/push-prompt";
import { AlertPopup } from "@/components/notifications/alert-popup";
import { MessageChime } from "@/components/notifications/message-chime";
import { SearchProvider } from "@/components/search/search-provider";
import { ShortcutsProvider } from "@/components/shell/shortcuts-provider";
import { KeyboardNavProvider } from "@/components/shell/keyboard-nav-provider";
import { listStoreNavLinks } from "@/lib/stores/service";
import { getMyStaffPhotoUrl } from "@/lib/hr/my-profile";
import { getMyShownKeys } from "@/lib/favorites/service";
import { FavoritesProvider } from "@/components/favorites/favorites-provider";
import { PresenceProvider } from "@/components/comms/presence";
import { CommsReadSync } from "@/components/comms/read-sync";
import { AppBadge } from "@/components/pwa/app-badge";
import { aiFeaturesEnabled } from "@/lib/ai/feature-flag";
import { AskGarments } from "@/components/ai/ask-garments";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  // 0659: a login still holding the temporary password emailed to it goes
  // nowhere in the app until it has chosen its own.
  if (user.mustChangePassword) redirect("/set-password");

  // THE UNIT IS RESOLVED ONCE, HERE, FOR THE WHOLE REQUEST.
  //
  // This replaced a direct `from("locations").eq("is_active", true)` that
  // offered EVERY unit to EVERY operator regardless of their roles — harmless
  // while HO was the only one, and an access hole the day Unit 2 has rows.
  // `getCurrentLocation()` goes through `my_locations()` (0483), which
  // delegates to `has_location_access()`, so this list and Phase 1's RLS read
  // one rule.
  //
  // ALL FOUR IN ONE ROUND (2026-10-14, "localhost taking time on every
  // navigation"): they were three serial awaits, ~240 ms each from a dev
  // machine to the Seoul database. None depends on another — every one only
  // reads, and the unit and the photo reuse the user this request already
  // loaded (`getAppUser` is memoised per request).
  //
  // Roles are only fetched for a real Super Admin — `realIsSuperAdmin`, not
  // `isSuperAdmin`, so the switcher stays reachable while already previewing.
  const [{ location, allowed, source }, stores, photoUrl, previewableRoles, favoriteKeys] = await Promise.all([
    getCurrentLocation(),
    listStoreNavLinks(),
    getMyStaffPhotoUrl(),
    user.realIsSuperAdmin ? listPreviewableRoles() : Promise.resolve([]),
    // 0812: which tiles are on this person's Home, for the top bar's ☆ — in the same round.
    getMyShownKeys(user),
  ]);

  return (
    <PermissionProvider user={user}>
      {/* Who is online (user 2026-11-12): any open ERP screen counts, not only Pulse. */}
      <PresenceProvider userId={user.id}>
      {/* 0871: a chat read on another device of this person clears here too. */}
      <CommsReadSync userId={user.id} />
      <AppBadge userId={user.id} />
      <FavoritesProvider initial={favoriteKeys}>
      <LocationProvider value={{ current: location, allowed, source }}>
        <SearchProvider>
          <ShortcutsProvider>
            <KeyboardNavProvider>
              {/* THE FLOATING WORK PANEL (2026-10-01, frame option A). Rail, module
                  menu and top bar sit on `bg-canvas` with no lines between them;
                  the tab strip and the page live in ONE white panel laid on it,
                  whose edge is the only divider the frame draws. Rationale on
                  `--canvas` in globals.css. Below md the panel is the whole
                  screen again — no gutter, no corners — because the sidebars are
                  hidden there and MobileNav owns the bottom edge. */}
              {/* `overflow-clip`, NOT `overflow-hidden` (user 2026-11-30, screenshot 124159,
                  artifact "HR Rail Cut Off"). Hidden overflow is still a SCROLL CONTAINER: the
                  browser scrolls it sideways to bring a focused or scrolled-to element into view,
                  with no bar to show it. On the HR Dashboard (scrollbars hidden by design) that
                  slid the whole frame ~60px left and cut the module rail to a strip of word
                  endings until a reload. Clip looks identical and cannot be scrolled at all. */}
              <div data-app-shell className="flex h-screen overflow-clip bg-canvas">
                <Sidebar stores={stores} previewableRoles={previewableRoles} photoUrl={photoUrl} />
                <div className="flex min-w-0 flex-1 flex-col">
                  {/* FULL-HEIGHT CARD (user 2026-10-01, screenshot 3171, split
                      option A). The top bar used to sit on the canvas ABOVE the
                      panel, so the panel's edge turned a corner under it and the
                      split between menu and page was L-shaped. Now the panel
                      runs the full height and holds the top bar, the tabs and
                      the page — one unbroken edge.
                      FLUSH TO THE WINDOW (user 2026-10-01: "no need that gap
                      floating near the end of the screen"). A 10px gap with
                      rounded corners was tried first; the panel now meets the
                      top, right and bottom of the window and keeps only its
                      LEFT edge, a hairline, which is the split itself. The soft
                      shadow it also cast onto the navigation was removed
                      (user 2026-11-30, "Page Colour Options" option B): it
                      painted a grey band down the white menu's right edge.
                      NO `overflow-hidden`: the top bar's dropdowns open from
                      inside this box and must not be clipped by it. */}
                  <div
                    data-work-panel
                    className="flex min-h-0 flex-1 flex-col bg-panel md:border-l md:border-panel-edge"
                  >
                  {/* PHONE ONLY since the sidebar dock (user 2026-10-01): on a
                      desktop the unit, role preview and account live at the foot
                      of the sidebar, and search / bell / appearance at the end of
                      the tab strip — so the strip is the panel's first row. */}
                  <Topbar previewableRoles={previewableRoles} />
                  <RolePreviewBanner />
                  <WorkspaceTabsBar />
                  {/* Below md the bottom padding clears MobileNav's docked tab bar —
                  56px plus the iOS home-indicator inset, plus the usual 16px;
                  `md:pb-6` is ordinary page padding, and a page-mounted
                  MasterFullScreen's footer deliberately sits ON that 24px
                  rather than cancelling it.

                  THE `-mb-6` THIS COMMENT USED TO NAME IS GONE. The card bled
                  over the padding until 2026-08-27, when the client asked for
                  the footer to stop reading as a bar welded to the window
                  ("can we make it curved, plain, without the bar"); the bleed
                  was withdrawn and the card is a card again, with the same 24px
                  under it every other page has. `master-full-screen.tsx` keeps
                  the full history — both complaints, and why the later one
                  wins. A comment naming an offset that no longer exists sends
                  the next reader looking for a bug in the wrong file. */}
                  {/* `flex flex-col`: a page-mounted editor FILLS this without a
                  percentage. `h-full` on the editor resolves only while every
                  ancestor has a definite height, and that chain is long enough
                  to break quietly — on the deployed build the staff editor came
                  out half-height with dead page beneath it (client 2026-09-16:
                  "still there is some extra space in bottom"), while the same
                  markup filled the screen locally. A flex parent asks nothing of
                  the ancestors: the child says `min-h-0 flex-1` and gets what is
                  left.
                  `*:w-full` is the half that was missing the first time. In a
                  flex column a child with `mx-auto` does NOT stretch — auto
                  margins turn it shrink-to-fit — so the dashboard's
                  `mx-auto max-w-[1440px]` root collapsed to its content and
                  floated in the middle of the workspace with dead bands either
                  side, where as a block it had filled the pane edge to edge
                  (client 2026-09-17, screenshot 2909). `w-full` gives every
                  page root back the width a block had; `max-w-*` still caps
                  it and `mx-auto` still centres what is left over.
                  The 4.5rem bottom pad is room for the phone tab bar. A page
                  editor (`data-editor-page`) hides that bar AND runs edge to
                  edge on a phone, so the padding goes to 0 there and the
                  editor supplies its own 16px gutter (globals.css, "PHONE
                  EDITOR"). */}
                  <main className="ty-workspace flex flex-1 flex-col overflow-y-auto p-4 pb-[calc(4.5rem+env(safe-area-inset-bottom))] *:w-full max-md:has-[[data-editor-page]]:p-0 md:pb-6 has-[[data-comms-frame]]:px-0 has-[[data-comms-frame]]:pt-0 md:has-[[data-comms-frame]]:pb-0 has-[[data-assist-frame]]:pt-0 md:has-[[data-assist-frame]]:px-0 md:has-[[data-assist-frame]]:pb-0">
                    {children}
                  </main>
                  </div>
                  <MobileNav stores={stores} />
                  <PushPrompt userId={user.id} />
                  <AlertPopup />
                  {/* GarmentS-only AI (AGENTS.md): one call into components/ai, off unless AI_FEATURES=on. */}
                  {aiFeaturesEnabled() && <AskGarments />}
                  <MessageChime />
                </div>
              </div>
            </KeyboardNavProvider>
          </ShortcutsProvider>
        </SearchProvider>
      </LocationProvider>
      </FavoritesProvider>
    </PresenceProvider>
    </PermissionProvider>
  );
}
