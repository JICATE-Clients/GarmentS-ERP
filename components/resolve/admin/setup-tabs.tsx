"use client";

import { useState, type ReactNode } from "react";
import { Tabs } from "@/components/ui/tabs";

/**
 * A merged Resolve ▸ Settings screen's tab strip (user 2026-11-25: Settings cut
 * from 9 rows to 6; 2026-11-26: 6 rows to 3). Job Types & Teams holds Repair
 * Types · Teams · Special Rules on its Repair side and Help Types · Reply Time
 * on its IT side; its Assist & Rules side holds Problem List · Unit Rules.
 *
 * Each tab's content is rendered by the server page and handed in, so switching
 * is instant and every screen keeps its own data and actions untouched. The open
 * tab is written to `?tab=` with `replaceState` (no refetch), which is what lets
 * the five old addresses redirect straight onto the tab they used to be.
 */
export function SetupTabs({
  items,
  initial,
  keepMounted = false,
}: {
  items: { key: string; label: string; content: ReactNode }[];
  initial: string;
  /**
   * Keep every tab mounted and hide the others, so a tab holding a form with its
   * own Save (Unit Rules) keeps what was typed when the operator looks at another
   * tab and comes back. Every tab hands `Tabs` the SAME panel tree, so React
   * reconciles it in place instead of remounting it.
   */
  keepMounted?: boolean;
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

  if (keepMounted) {
    const panels = (
      <>
        {items.map((i) => (
          <div key={i.key} hidden={i.key !== tab}>
            {i.content}
          </div>
        ))}
      </>
    );
    return <Tabs items={items.map((i) => ({ ...i, content: panels }))} value={tab} onChange={change} />;
  }
  return <Tabs items={items} value={tab} onChange={change} />;
}
