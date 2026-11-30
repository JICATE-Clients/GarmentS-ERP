"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { editorCount, opensFullEditor, subscribeEditors, useRecordLanding } from "@/lib/editor-presence";

/**
 * Open ONE RECORD from a link — `?open=<id>` — the sibling of `useCreateIntent`
 * (`?new=1`), same shape and same reasons.
 *
 * Built for the Internal Work Order screen's "Open Fabric BOM" (2026-09-19): a
 * Yarn or Fabric IWO is planned on `/orders/iwo-fabric-bom`, and the link lands
 * the operator IN that work order's BOM rather than on a list they then have to
 * search. Generic because nothing about it is IWO-specific.
 *
 * THE CALLBACK IS AN EFFECT EVENT (React 19.2's `useEffectEvent`), so a screen
 * can hand in a function that sets state, the effect always calls the LATEST
 * one, and nothing writes a ref during render (`react-hooks/refs` refuses
 * that — `useCreateIntent` still does it and fails the rule). It runs once per
 * link: the parameter is stripped from the URL straight after, so a refresh
 * cannot re-open a record the operator has since closed.
 *
 * The callback decides what an unknown id means — usually nothing, because the
 * record is not in the list this unit can see.
 */
export function useOpenIntent(onOpen: (id: string) => void) {
  const params = useSearchParams();
  const pathname = usePathname();
  const open = useEffectEvent(onOpen);

  /* NO FLASH OF THE MENU (user 2026-11-30, artifact "No Menu Flash"). On a
     route whose record opens in a full editor, hold the sidebar down and the
     list hidden from the first render until that editor is on screen — so it
     is the first thing the operator sees. Released when an editor registers
     (`editorCount`), or after 3 s if the record never opens (deleted, another
     unit's), so nothing can stay hidden. */
  const [landing, setLanding] = useState(() => opensFullEditor(pathname) && params.has("open"));
  useRecordLanding(landing);
  useEffect(() => {
    if (!landing) return;
    const done = () => setLanding(false);
    const t = window.setTimeout(done, 3000);
    const stop = subscribeEditors(() => {
      if (editorCount() > 0) done();
    });
    return () => {
      window.clearTimeout(t);
      stop();
    };
  }, [landing]);

  useEffect(() => {
    const id = params.get("open");
    if (!id) return;
    open(id);
    /*
     * STRIPPED WITH `history.replaceState`, NOT `router.replace` (user
     * 2026-10-15: "Back option is not working … for example costing").
     * `router.replace` is ASYNC: until it commits, `window.location` still
     * carries `?open=`. The status boxes write `?status=` with replaceState
     * FROM `window.location`, so a click in that window wrote the stale
     * `?open=` back; the effect re-fired and re-opened the record — and every
     * editor's Back (which only flips local state to the list) was undone the
     * moment it ran. Costing's own one-shot links hit this exact race on
     * 2026-10-09 and moved to replaceState; this is the same fix for the ten
     * screens that open a record from a link. replaceState is synchronous —
     * nothing can read the old address after it — and Next keeps
     * `useSearchParams` in step with it.
     */
    const next = new URLSearchParams(window.location.search);
    next.delete("open");
    const qs = next.toString();
    window.history.replaceState(window.history.state, "", qs ? `${pathname}?${qs}` : pathname);
  }, [params, pathname]);
}
