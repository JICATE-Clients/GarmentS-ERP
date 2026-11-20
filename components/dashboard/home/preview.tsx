"use client";

import Link from "next/link";
import { createContext, useContext, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Sheet } from "@/components/ui/sheet";
import { buttonClasses } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { PreviewRow } from "@/lib/dashboard/home/types";

/**
 * THE PREVIEW PANEL (plan v3): a tile or a Needs-you item opens its top rows in a small
 * side sheet instead of leaving Home; "Open full list" goes to the filtered screen.
 *
 * The rows arrive with the page — every card already read them — so opening the panel
 * costs no request. One Sheet for the whole page, fed through context, so twenty tiles
 * do not mount twenty sheets.
 *
 * A tile with no rows is a plain link: a panel that would only say "open the list" is a
 * click that does nothing.
 */

type Open = { title: string; href: string; rows: PreviewRow[]; origin: DOMRect | null };
const Ctx = createContext<(o: Open) => void>(() => {});

export function PreviewHost({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<Open | null>(null);
  return (
    <Ctx.Provider value={setOpen}>
      {children}
      <Sheet
        open={!!open}
        onClose={() => setOpen(null)}
        title={open?.title ?? ""}
        size="sm"
        alignToPane
        origin={open?.origin ?? null}
        footer={
          open ? (
            <Link href={open.href} className={buttonClasses({ variant: "primary" })} onClick={() => setOpen(null)}>
              Open full list
            </Link>
          ) : null
        }
      >
        <ul className="divide-y divide-border">
          {(open?.rows ?? []).map((r) => {
            const body = (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-heading">{r.label}</span>
                  {r.sub && <span className="block truncate text-xs text-muted-foreground">{r.sub}</span>}
                </span>
                {r.aside && <span className="shrink-0 text-xs font-semibold tabular-nums text-muted-foreground">{r.aside}</span>}
                {r.href && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
              </>
            );
            return (
              <li key={r.key}>
                {r.href ? (
                  <Link href={r.href} onClick={() => setOpen(null)} className="flex items-center gap-3 py-2.5 hover:text-primary">
                    {body}
                  </Link>
                ) : (
                  <div className="flex items-center gap-3 py-2.5">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      </Sheet>
    </Ctx.Provider>
  );
}

/** The clickable surface of a tile. Renders a link when there is nothing to preview. */
export function PreviewTrigger({
  title,
  href,
  rows,
  className,
  children,
}: {
  title: string;
  href: string;
  rows: PreviewRow[];
  className?: string;
  children: ReactNode;
}) {
  const open = useContext(Ctx);
  const cls = cn("block w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-primary", className);
  if (!rows.length) {
    return (
      <Link href={href} className={cls}>
        {children}
      </Link>
    );
  }
  return (
    <button
      type="button"
      className={cls}
      // currentTarget, never target: the click can land on a text node inside (AGENTS.md, sub-detail sheets).
      onClick={(e) => open({ title, href, rows, origin: e.currentTarget.getBoundingClientRect() })}
    >
      {children}
    </button>
  );
}
