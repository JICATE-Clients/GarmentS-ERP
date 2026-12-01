"use client";

/**
 * "Is a full-page record editor on screen right now?"
 *
 * The app shell keeps a 224px sidebar beside every route. That is right for a
 * list, and wrong for a document editor: the editor already carries its own
 * section rail, so the operator ends up with two vertical navigations and a
 * form squeezed between them (client 2026-08-10). While one is open the sidebar
 * stands down and the editor gets the full width.
 *
 * WHY A MODULE COUNTER AND NOT A CONTEXT PROVIDER. The shape is copied
 * deliberately from `lib/reload-guard.ts`, which answers the same kind of
 * question ("is anything busy?") for a consumer that is nowhere near the
 * component that knows the answer. A provider would have to wrap the layout AND
 * be threaded past the server/client boundary that `app/(app)/layout.tsx` sits
 * on; a module counter is read by anyone who imports it.
 *
 * COUNTED, NOT A BOOLEAN, for the reason the reload guard is: two editors can
 * legitimately overlap for a frame during a route change, and a plain flag
 * would be cleared by the first one to unmount, leaving the sidebar back while
 * the second editor is still on screen.
 *
 * REGISTRATION IS AN EFFECT WITH A CLEANUP, which is what makes this safe to
 * put in a shared shell. AGENTS.md records the opposite: an ungated `dirty`
 * flag feeding `useUnsavedGuard` pinned the PWA auto-update off for a whole
 * session because nothing ever released it. Here an unmount — including one
 * caused by an error boundary — releases the count, so the sidebar cannot get
 * stuck hidden.
 */

import { useEffect, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";

let openCount = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

/**
 * Declare that a full-page editor is on screen. Called by `MasterFullScreen`
 * for its page mount only — an overlay sits ON TOP of the shell, so the sidebar
 * behind it is already covered and hiding it would just make the scrim jump.
 */
export function useEditorPresence(open: boolean): void {
  useEffect(() => {
    if (!open) return;
    openCount += 1;
    emit();
    return () => {
      openCount = Math.max(0, openCount - 1);
      emit();
    };
  }, [open]);
}

/**
 * Read it. `useSyncExternalStore` rather than `useState` + an effect so the
 * shell re-renders in the same commit the editor mounts in — an effect-based
 * read would paint the sidebar for one frame before removing it.
 *
 * The server snapshot is `false`: the shell renders on the server, where no
 * editor can be mounted, and returning anything else would hydrate a sidebar
 * that disagrees with the markup.
 */
export function useEditorOpen(): boolean {
  const counted = useSyncExternalStore(
    subscribe,
    () => openCount > 0 || landingCount > 0,
    () => false,
  );
  const pathname = usePathname();
  const params = useSearchParams();
  return counted || (OPENS_FULL_EDITOR.has(pathname) && params.has("open"));
}

/**
 * A RECORD ON ITS WAY (user 2026-11-30, artifact "No Menu Flash": "intha menu
 * kattama … oru second kattitu than poguthu apdi vara kudathu"). Coming back to
 * a remembered record painted the module menu and the list for about a second,
 * then the editor. `useOpenIntent` holds this while a `?open=` is being opened
 * on a route in `OPENS_FULL_EDITOR`: the sidebar stays down (`useEditorOpen`),
 * and the page area shows "Opening the record…" instead of the list
 * (`html[data-record-landing]`, app/globals.css). Kept apart from `openCount`
 * so the landing can tell when the real editor has taken over (`editorCount`).
 */
let landingCount = 0;

function paintLanding(): void {
  if (typeof document !== "undefined") {
    document.documentElement.toggleAttribute("data-record-landing", landingCount > 0);
  }
}

export function useRecordLanding(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    landingCount += 1;
    paintLanding();
    emit();
    return () => {
      landingCount = Math.max(0, landingCount - 1);
      paintLanding();
      emit();
    };
  }, [active]);
}

/** How many real editors are on screen (not counting landings). */
export function editorCount(): number {
  return openCount;
}

export { subscribe as subscribeEditors };

/** Does `?open=` on this route land in a full editor (see `OPENS_FULL_EDITOR`)? */
export function opensFullEditor(pathname: string): boolean {
  return OPENS_FULL_EDITOR.has(pathname);
}

/**
 * Routes where `?open=<id>` lands in a FULL-PAGE editor (user 2026-11-17,
 * artifact "Order Entry Direct Open"). The counter above cannot answer on the
 * server — no editor is mounted there — so the first HTML painted the sidebar
 * menu, and it vanished only once the editor's effect ran. Reading the address
 * lets the server and the first client render agree that the sidebar is down.
 *
 * Only routes whose `?open=` opens an editor that stands the sidebar down
 * belong here — a page mount, or a `MasterFullScreen` overlay (which has done
 * so since 2026-10-05). A Sheet-based editor does not, and listing one would
 * drop the sidebar for a moment and bring it back. The screen holds its own `useEditorPresence` while the
 * open is in flight, because `useOpenIntent` strips `?open=` as it opens.
 */
const OPENS_FULL_EDITOR = new Set<string>([
  "/orders/garment-orders", // Order Entry — page mount
  "/orders/fabric-bom", // Fabric Plan — overlay, which also stands the sidebar down (2026-10-05)
  "/orders/budgets", // Budgeting — overlay, same
  // Every screen that reopens a remembered record into a MasterFullScreen
  // (2026-11-30, "Keep My Place" + "No Menu Flash"). A Sheet-based screen (most
  // of HR) must NOT be listed: its sheet does not stand the sidebar down, so
  // the menu would vanish and come back.
  "/sales/sample-entry",
  "/sales/sample-costing",
  "/sales/sample-fabric-plan",
  "/sales/sample-accessories-plan",
  "/orders/material-bom",
  "/orders/iwo-budgets",
  "/orders/iwo-fabric-bom",
  "/orders/iwo-material-bom",
  "/hr/staff",
  "/hr/workers",
  // The Orders editors that joined on 2026-12-01 ("Keep My Place Audit", A) —
  // each a MasterFullScreen. The inline editors (TA Plan, TA Style …) and the
  // Sheet screens (Approval, PD Request …) are deliberately not here.
  "/orders/cad",
  "/orders/fabric-plan",
  "/orders/internal-work-orders",
  "/orders/packing-advice",
  "/orders/process-amendments",
  "/orders/styles",
]);
