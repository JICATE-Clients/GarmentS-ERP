"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Input } from "@/components/ui/input";
import { COMMON_REACTIONS, EMOJI_CATEGORIES, emojiName, searchEmoji } from "@/lib/comms/emoji";
import { cn } from "@/lib/utils";

const COLS = 8;

/**
 * The reaction picker (0760). Native Unicode from `lib/comms/emoji.ts` — no
 * images, no dependency — so it is the same catalog the server's
 * comm_allowed_emoji() accepts: nothing on offer here can be refused there.
 *
 * Keyboard: it opens with the search box focused; ↓ moves into the grid, the
 * arrows walk it (8 to a row), Enter picks, Escape closes without picking —
 * and so does a click outside. It opens UPWARD when there is no room below,
 * so a picker on the newest message is not cut off by the composer.
 *
 * `role="dialog"` is deliberate: the hub's keyboard contract and the reload
 * guard both recognise an open dialog, so Enter here picks an emoji instead of
 * being read as "send".
 */
export function EmojiPicker({
  onPick,
  onClose,
  anchor,
  label = "Pick a reaction",
}: {
  onPick: (emoji: string) => void;
  onClose: () => void;
  /** The button that opened it — for choosing up or down, and for focus return. */
  anchor: HTMLElement | null;
  /** What the dialog is called — the composer inserts rather than reacts. */
  label?: string;
}) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string>("common");
  const boxRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [up] = useState(() => {
    if (!anchor || typeof window === "undefined") return false;
    const r = anchor.getBoundingClientRect();
    return window.innerHeight - r.bottom < 360 && r.top > 360;
  });

  const shown = useMemo(() => {
    if (q.trim()) return searchEmoji(q).map((x) => x.e);
    if (cat === "common") return [...COMMON_REACTIONS];
    return EMOJI_CATEGORIES.find((c) => c.key === cat)?.emojis.map((x) => x.e) ?? [];
  }, [q, cat]);

  // ALWAYS WHOLE (user 2026-11-17, artifact "Pulse Emoji Panel Fit"): it hangs
  // off its anchor's right end and grows left, which on a short channel
  // message ran it under the sidebar. If that cuts it off, it flips to grow
  // RIGHT from the anchor's left end, and is nudged back if it still sticks
  // out. The bounds are the message row (the pane's width), else the window.
  // Positioned imperatively, before paint, so there is no flicker.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const row = box.closest("[id^='msg-']");
    const b = row ? row.getBoundingClientRect() : { left: 0, right: window.innerWidth };
    const pad = 8;
    let r = box.getBoundingClientRect();
    if (r.left >= b.left + pad) return;
    box.style.right = "auto";
    box.style.left = "0";
    r = box.getBoundingClientRect();
    const over = r.right - (b.right - pad);
    if (over > 0) box.style.left = `${-Math.min(over, r.left - (b.left + pad))}px`;
  }, []);

  useEffect(() => {
    searchRef.current?.focus();
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [anchor, onClose]);

  function close() {
    onClose();
    anchor?.focus();
  }

  function cells(): HTMLButtonElement[] {
    return Array.from(boxRef.current?.querySelectorAll<HTMLButtonElement>("[data-emoji-cell]") ?? []);
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    const list = cells();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.target === searchRef.current) {
      if (e.key === "ArrowDown" && list.length) {
        e.preventDefault();
        list[0].focus();
      } else if (e.key === "Enter" && list.length) {
        // Enter in the search box picks the first match — type "thum", Enter.
        e.preventDefault();
        onPick(list[0].dataset.emojiCell!);
      }
      return;
    }
    if (at < 0) return;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLS, ArrowUp: -COLS }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const next = at + step;
    if (next < 0) searchRef.current?.focus();
    else list[Math.min(next, list.length - 1)]?.focus();
  }

  return (
    <div
      ref={boxRef}
      role="dialog"
      aria-label={label}
      onKeyDown={onKey}
      className={cn(
        "absolute right-0 z-30 w-[min(20rem,calc(100vw-2rem))] rounded-lg border border-border bg-surface p-2 shadow-lg",
        up ? "bottom-full mb-1" : "top-full mt-1",
      )}
    >
      {/* caps-input: exempt -- a search box; the query is not a stored value */}
      <Input
        ref={searchRef}
        type="search"
        uppercase={false}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search emoji"
        aria-label="Search emoji"
        className="mb-2"
      />
      {!q.trim() && (
        <div role="tablist" aria-label="Emoji categories" className="mb-1 flex flex-wrap gap-1">
          {[{ key: "common", label: "Common" }, ...EMOJI_CATEGORIES].map((c) => (
            // button-shape: exempt -- a category tab inside the picker, a 22px text chip, not an action button
            <button
              key={c.key}
              type="button"
              role="tab"
              aria-selected={cat === c.key}
              onClick={() => setCat(c.key)}
              className={cn(
                "rounded px-1.5 py-0.5 text-[11px] font-medium",
                cat === c.key ? "bg-primary-soft text-primary" : "text-muted-foreground hover:bg-surface-muted",
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
      {shown.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">No emoji match “{q.trim()}”.</p>
      ) : (
        <div
          role="grid"
          aria-label="Emoji"
          // responsive: exempt -- an emoji grid, 8 cells of ~38px in a picker capped at calc(100vw - 2rem); it fits a 360px phone
          className="grid max-h-56 grid-cols-8 max-md:max-h-36 gap-0.5 overflow-y-auto"
        >
          {shown.map((e) => (
            // button-shape: exempt -- one emoji cell in a picker grid, a square glyph not a worded button
            <button
              key={e}
              type="button"
              data-emoji-cell={e}
              role="gridcell"
              aria-label={`React with ${emojiName(e)}`}
              title={emojiName(e)}
              onClick={() => onPick(e)}
              className="flex h-8 w-8 items-center justify-center rounded text-lg hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {e}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const RECENT_KEY = "pulse.recentEmoji";
const CAT_ICON: Record<string, string> = { recent: "🕘", smileys: "😀", gestures: "👋", hearts: "❤️", celebration: "🎉", work: "💼", symbols: "✅" };

function readRecent(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 18) : [];
  } catch {
    return [];
  }
}

function rememberRecent(e: string): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([e, ...readRecent().filter((x) => x !== e)].slice(0, 18)));
  } catch {
    // Storage blocked: the panel still works, it just forgets.
  }
}

/**
 * The message box's emoji panel (user 2026-11-17, artifact "Pulse Composer
 * Emoji", compact). WhatsApp's shape: it opens right above the ☺ and grows
 * RIGHT (the old picker hung off the far right of the box), category icons
 * along the top jump to their section and follow the scroll, a search pill,
 * then one scrolling list: Frequently used, Smileys, Hands, Hearts, Celebrate,
 * Work, Symbols. 352 × 300, nine to a row. A pick inserts and KEEPS IT OPEN
 * so several go in a row; Esc or a click outside the message box closes it.
 * Reactions keep `EmojiPicker` and their 6-emoji bar.
 *
 * Same catalogue as the reaction picker (`lib/comms/emoji.ts`). "Frequently
 * used" is this browser's own last picks, falling back to the common ten.
 */
export function ComposerEmojiPanel({
  anchor,
  onPick,
  onClose,
}: {
  /** The ☺ that opened it: focus returns there, and clicks beside it (the message box) keep it open. */
  anchor: HTMLElement | null;
  onPick: (emoji: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [recent] = useState<string[]>(() => {
    const r = readRecent();
    return r.length ? r : [...COMMON_REACTIONS];
  });
  const [cat, setCat] = useState<string>("recent");
  const boxRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const sections = useMemo(
    () => [
      { key: "recent", label: "Frequently used", emojis: recent },
      ...EMOJI_CATEGORIES.map((c) => ({ key: c.key, label: c.key === "smileys" ? "Smileys & People" : c.label, emojis: c.emojis.map((x) => x.e) })),
    ],
    [recent],
  );
  const hits = useMemo(() => (q.trim() ? searchEmoji(q).map((x) => x.e) : []), [q]);

  useEffect(() => {
    searchRef.current?.focus();
    const home = anchor?.parentElement ?? anchor;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (boxRef.current?.contains(t) || home?.contains(t)) return;
      onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [anchor, onClose]);

  function pick(e: string) {
    rememberRecent(e);
    onPick(e);
  }

  function jump(key: string) {
    setQ("");
    setCat(key);
    // Once the list is back (search cleared), bring that heading to the top.
    requestAnimationFrame(() => {
      const body = bodyRef.current;
      const h = body?.querySelector<HTMLElement>(`[data-emoji-section="${key}"]`);
      if (body && h) body.scrollTop = h.offsetTop - body.offsetTop;
    });
  }

  function onScroll() {
    const body = bodyRef.current;
    if (!body || q.trim()) return;
    let cur = sections[0].key;
    for (const h of Array.from(body.querySelectorAll<HTMLElement>("[data-emoji-section]"))) {
      if (h.offsetTop - body.offsetTop <= body.scrollTop + 4) cur = h.dataset.emojiSection ?? cur;
    }
    if (cur !== cat) setCat(cur);
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      anchor?.focus();
      return;
    }
    const cells = Array.from(bodyRef.current?.querySelectorAll<HTMLButtonElement>("[data-emoji-cell]") ?? []);
    if (e.target === searchRef.current) {
      if (e.key === "ArrowDown" && cells.length) {
        e.preventDefault();
        cells[0].focus();
      } else if (e.key === "Enter" && cells.length) {
        e.preventDefault();
        pick(cells[0].dataset.emojiCell!);
      }
      return;
    }
    const at = cells.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 9, ArrowUp: -9 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const next = at + step;
    if (next < 0) searchRef.current?.focus();
    else cells[Math.min(next, cells.length - 1)]?.focus();
  }

  const cell = (e: string, i: number, key: string) => (
    // button-shape: exempt -- one emoji cell in the message box's emoji panel, a square glyph
    <button
      key={`${key}-${e}-${i}`}
      type="button"
      data-emoji-cell={e}
      aria-label={emojiName(e)}
      title={emojiName(e)}
      onClick={() => pick(e)}
      className="flex aspect-square items-center justify-center rounded-md text-[21px] hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {e}
    </button>
  );

  return (
    <div
      ref={boxRef}
      role="dialog"
      aria-label="Insert an emoji"
      onKeyDown={onKey}
      className="absolute bottom-full left-0 z-30 mb-1.5 flex h-[300px] w-[min(22rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-xl"
    >
      <div role="tablist" aria-label="Emoji categories" className="flex border-b border-border px-1.5 pt-0.5">
        {sections.map((s) => (
          // button-shape: exempt -- a category icon tab along the panel's top, WhatsApp's row
          <button
            key={s.key}
            type="button"
            role="tab"
            aria-selected={!q.trim() && cat === s.key}
            aria-label={s.label}
            title={s.label}
            onClick={() => jump(s.key)}
            className={cn(
              "h-[30px] flex-1 border-b-[3px] text-[15px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              !q.trim() && cat === s.key ? "border-success" : "border-transparent opacity-60 grayscale hover:opacity-100 hover:grayscale-0",
            )}
          >
            {CAT_ICON[s.key] ?? "•"}
          </button>
        ))}
      </div>
      <div className="px-2 pb-0.5 pt-1.5">
        {/* caps-input: exempt -- a search box; the query is not a stored value */}
        <Input
          ref={searchRef}
          type="search"
          uppercase={false}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search emoji"
          aria-label="Search emoji"
          className="h-[30px] rounded-full text-[13px]"
        />
      </div>
      <div ref={bodyRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
        {q.trim() ? (
          hits.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">No emoji match “{q.trim()}”.</p>
          ) : (
            <div className="grid grid-cols-9">{hits.map((e, i) => cell(e, i, "hit"))}</div>
          )
        ) : (
          sections.map((s) => (
            <section key={s.key} aria-label={s.label}>
              <h4 data-emoji-section={s.key} className="sticky top-0 z-[1] bg-surface px-1 pb-0.5 pt-1.5 text-[11.5px] font-semibold text-muted-foreground">
                {s.label}
              </h4>
              <div className="grid grid-cols-9">{s.emojis.map((e, i) => cell(e, i, s.key))}</div>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
