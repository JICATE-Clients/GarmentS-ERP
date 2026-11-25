"use client";

import { useState, type ReactNode } from "react";
import { Tabs } from "@/components/ui/tabs";

/**
 * A merged Resolve ▸ Settings screen's tab strip (user 2026-11-25: Settings cut
 * from 9 rows to 6 — Repair Setup holds Repair Types · Teams · Special Rules,
 * IT Desk Setup holds Help Types · Reply Time).
 *
 * Each tab's content is rendered by the server page and handed in, so switching
 * is instant and every screen keeps its own data and actions untouched. The open
 * tab is written to `?tab=` with `replaceState` (no refetch), which is what lets
 * the five old addresses redirect straight onto the tab they used to be.
 */
export function SetupTabs({
  items,
  initial,
}: {
  items: { key: string; label: string; content: ReactNode }[];
  initial: string;
}) {
  const [tab, setTab] = useState(items.some((i) => i.key === initial) ? initial : items[0]?.key);

  function change(key: string) {
    setTab(key);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", key);
      window.history.replaceState(window.history.state, "", url);
    } catch {
      // The URL is a convenience for bookmarks; the tab itself already switched.
    }
  }

  return <Tabs items={items} value={tab} onChange={change} />;
}
