"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { DropdownItem } from "@/components/ui/dropdown-menu";
import { useModalGuard } from "@/lib/reload-guard";
import { cn } from "@/lib/utils";

/**
 * A CHAT ROW'S ACTIONS ON A PHONE (user 2026-11-24, screenshot of the ⌄ menu:
 * "mobile view la intha field varala, iOS and Android"). The row's ⌄ is a
 * hover control and was hidden below md, so on a phone Archive /
 * Pin / Star / Mute / Leave could not be reached from the list at all. The ⌄
 * stays hover-only (same day: "mouse hover pannaa mattum"), so on a touch
 * phone this sheet, opened by a long-press, is the way in.
 *
 * WhatsApp's phone answer is a LONG-PRESS on the chat, so that is the way in
 * (conversation-list.tsx, `useRowHold`), and this is what it opens: the SAME
 * `DropdownItem[]` the ⌄ menu shows, as a bottom sheet with thumb-sized rows.
 * One list of actions, two ways to open it — a phone never gets a different
 * set from a laptop.
 *
 * A hand-rolled overlay, so it registers with the reload guard itself
 * (`useModalGuard`) and says role="dialog" for the guard's DOM scan. Esc, a tap
 * on the dimmed area, or picking an action closes it.
 */
export function ChatRowSheet({
  open,
  title,
  items,
  onClose,
}: {
  open: boolean;
  title: string;
  items: DropdownItem[];
  onClose: () => void;
}) {
  useModalGuard(open);
  const first = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    first.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[80] flex flex-col justify-end md:hidden" role="dialog" aria-modal="true" aria-label={`Actions for ${title}`}>
      <button type="button" aria-label="Close" tabIndex={-1} className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative rounded-t-2xl bg-surface pb-[max(10px,env(safe-area-inset-bottom))] pt-2 shadow-xl">
        <div className="mx-auto mb-1.5 h-1 w-10 rounded-full bg-border" aria-hidden />
        {/* truncate-reveal: exempt -- the chat's own row, with its full name, is right behind the sheet */}
        <p className="truncate px-5 pb-1.5 pt-1 text-[13px] font-semibold text-muted-foreground">{title}</p>
        <ul className="max-h-[60vh] overflow-y-auto">
          {items.map((it, i) => {
            const Icon = it.icon;
            return (
              <li key={`${it.label}-${i}`} className={cn(it.separatorBefore && "mt-1 border-t border-border pt-1")}>
                <button
                  ref={i === 0 ? first : undefined}
                  type="button"
                  disabled={it.disabled}
                  onClick={() => {
                    onClose();
                    it.onClick();
                  }}
                  className={cn(
                    "flex min-h-12 w-full items-center gap-4 px-5 text-left text-[15px] disabled:opacity-50 active:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-none",
                    it.danger ? "text-danger" : "text-foreground",
                  )}
                >
                  {Icon && <Icon className="h-5 w-5 shrink-0" aria-hidden />}
                  <span className="min-w-0 flex-1">
                    {it.label}
                    {it.hint && <span className="block text-[12px] text-muted-foreground">{it.hint}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>,
    document.body,
  );
}
