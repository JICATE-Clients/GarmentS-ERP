"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useModalGuard } from "@/lib/reload-guard";
import { cn } from "@/lib/utils";

/** Where a "Jump to…" choice lands: a calendar day, or the conversation's first message. */
export type JumpTarget = { kind: "day"; date: Date } | { kind: "beginning" };

const pad = (n: number) => String(n).padStart(2, "0");
/** `YYYY-MM-DD` in the viewer's time zone — the value an `<input type="date">` holds. */
export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function daysAgo(n: number): Date {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - n);
}

const OPTIONS: { label: string; target: () => JumpTarget }[] = [
  { label: "Today", target: () => ({ kind: "day", date: daysAgo(0) }) },
  { label: "Yesterday", target: () => ({ kind: "day", date: daysAgo(1) }) },
  { label: "Last week", target: () => ({ kind: "day", date: daysAgo(7) }) },
  {
    label: "Last month",
    target: () => {
      const d = new Date();
      return { kind: "day", date: new Date(d.getFullYear(), d.getMonth() - 1, d.getDate()) };
    },
  },
  { label: "The very beginning", target: () => ({ kind: "beginning" }) },
];

/**
 * A chat's day pill that opens "Jump to…" (user 2026-11-16, artifact "Jump to
 * Date", Slack's menu): Today, Yesterday, Last week, Last month, The very
 * beginning, and Jump to a specific date. The pill still READS as the day it
 * heads; the choice is handed to `onJump`, which owns loading older pages and
 * scrolling (conversation-view.tsx).
 *
 * The menu is a small popover under the pill, not a Sheet, so it registers
 * with the reload guard itself (`useModalGuard`). ↑ ↓ move, Enter picks, Esc
 * closes (or steps back from the date box to the list) and keeps the key from
 * reaching the page's Esc ladder.
 */
export function JumpToDayPill({
  label,
  onJump,
  className,
}: {
  label: string;
  onJump: (target: JumpTarget) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"menu" | "date">("menu");
  const [active, setActive] = useState(0);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const dateRef = useRef<HTMLInputElement>(null);
  const menuId = useId();
  useModalGuard(open);

  const count = OPTIONS.length + 1; // + "Jump to a specific date"
  const today = isoDay(new Date());

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (step === "menu") itemRefs.current[active]?.focus();
    else dateRef.current?.focus();
  }, [open, step, active]);

  function close(refocus = true) {
    setOpen(false);
    if (refocus) pillRef.current?.focus();
  }

  function openMenu() {
    setStep("menu");
    setActive(0);
    setError(null);
    setOpen(true);
  }

  function pick(i: number) {
    if (i === OPTIONS.length) {
      setValue(today);
      setError(null);
      setStep("date");
      return;
    }
    close();
    onJump(OPTIONS[i].target());
  }

  function goToDate() {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!m) return setError("Pick a date.");
    if (value > today) return setError("Pick today or an earlier date.");
    close();
    onJump({ kind: "day", date: new Date(+m[1], +m[2] - 1, +m[3]) });
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === "Escape") {
      handled();
      if (step === "date") {
        setStep("menu");
        setActive(OPTIONS.length);
      } else close();
      return;
    }
    if (step === "date") {
      if (e.key === "Enter") {
        handled();
        goToDate();
      }
      return;
    }
    if (e.key === "ArrowDown") {
      handled();
      setActive((a) => (a + 1) % count);
    } else if (e.key === "ArrowUp") {
      handled();
      setActive((a) => (a - 1 + count) % count);
    } else if (e.key === "Home") {
      handled();
      setActive(0);
    } else if (e.key === "End") {
      handled();
      setActive(count - 1);
    } else if (e.key === "Enter" || e.key === " ") {
      handled();
      pick(active);
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  return (
    <div ref={wrapRef} className={cn("relative inline-flex", className)}>
      {/* button-shape: exempt -- the day pill is a round chip, Slack's "Today ⌄" */}
      <button
        ref={pillRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title="Jump to a date"
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            e.stopPropagation();
            openMenu();
          }
        }}
        className={cn(
          "inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-0.5 text-[12px] font-bold text-muted-foreground",
          "hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          open && "border-primary text-primary",
        )}
      >
        {label}
        <ChevronDown className="h-3 w-3" aria-hidden />
      </button>

      {open && (
        <div
          id={menuId}
          role={step === "menu" ? "menu" : "dialog"}
          aria-label={step === "menu" ? "Jump to" : "Jump to a specific date"}
          onKeyDown={onKey}
          className="absolute left-1/2 top-full z-30 mt-1.5 w-60 -translate-x-1/2 rounded-[10px] border border-border bg-surface py-1.5 text-left shadow-lg"
        >
          {step === "menu" ? (
            <>
              <p className="px-3.5 pb-1 pt-1 text-xs text-muted-foreground">Jump to…</p>
              {OPTIONS.map((o, i) => (
                <MenuItem
                  key={o.label}
                  ref={(el) => {
                    itemRefs.current[i] = el;
                  }}
                  active={active === i}
                  onHover={() => setActive(i)}
                  onPick={() => pick(i)}
                >
                  {o.label}
                </MenuItem>
              ))}
              <div className="my-1.5 border-t border-border" role="separator" />
              <MenuItem
                ref={(el) => {
                  itemRefs.current[OPTIONS.length] = el;
                }}
                active={active === OPTIONS.length}
                onHover={() => setActive(OPTIONS.length)}
                onPick={() => pick(OPTIONS.length)}
              >
                Jump to a specific date
              </MenuItem>
            </>
          ) : (
            <div className="flex flex-col gap-2 px-3 py-1">
              {/* button-shape: exempt -- an inline text link back to the list */}
              <button
                type="button"
                onClick={() => {
                  setStep("menu");
                  setActive(OPTIONS.length);
                }}
                className="inline-flex w-fit items-center gap-1 text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ArrowLeft className="h-3 w-3" aria-hidden /> Jump to…
              </button>
              <div className="flex gap-1.5">
                <Input
                  ref={dateRef}
                  type="date"
                  max={today}
                  value={value}
                  aria-label="Date"
                  aria-invalid={!!error}
                  onChange={(e) => {
                    setValue(e.target.value);
                    setError(null);
                  }}
                  className="min-w-0 flex-1"
                />
                <Button size="sm" onClick={goToDate}>
                  Go
                </Button>
              </div>
              {error && (
                <p className="text-xs text-danger" role="alert">
                  {error}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function MenuItem({
  ref,
  active,
  onHover,
  onPick,
  children,
}: {
  ref: (el: HTMLButtonElement | null) => void;
  active: boolean;
  onHover: () => void;
  onPick: () => void;
  children: React.ReactNode;
}) {
  return (
    // button-shape: exempt -- a menu row, not an action button
    <button
      ref={ref}
      type="button"
      role="menuitem"
      tabIndex={active ? 0 : -1}
      onMouseMove={onHover}
      onClick={onPick}
      className={cn(
        "block w-full px-3.5 py-1.5 text-left text-sm text-foreground focus-visible:outline-none",
        active && "bg-primary text-primary-foreground",
      )}
    >
      {children}
    </button>
  );
}
