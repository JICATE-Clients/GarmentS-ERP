import { cn } from "@/lib/utils";
import { Truncated } from "./truncated";

/**
 * THE REFERENCE LINE OF A CARD (client 2026-11-20): the document numbers a card belongs to —
 * KO No, RE No, GRN No, PO No — on one line at the card's top, in the primary colour and mono,
 * joined " · " ("KO/26-27/0001 · HO/RE/26-27/0035"), with an optional outline badge on the right
 * (the fabric category, say). One primitive so every card reads its numbers the same way.
 *
 * Blank refs are dropped, and nothing renders when none is left. Both halves truncate with a
 * reveal (AGENTS.md "Truncated values") — the refs give way first, the badge is capped.
 */
export function DocRefHeader({
  refs,
  badge,
  className,
}: {
  /** In reading order, parent document first. `null` / `""` entries are skipped. */
  refs: ReadonlyArray<string | null | undefined>;
  /** Right-aligned outline badge — a category or kind, never a status (that is `StatusPill`). */
  badge?: string | null;
  className?: string;
}) {
  const text = refs.filter((r): r is string => !!r && r.trim() !== "").join(" · ");
  if (!text && !badge) return null;
  return (
    <div className={cn("flex min-w-0 items-center gap-2", className)}>
      {text ? <Truncated className="block min-w-0 flex-1 font-mono text-xs font-bold text-primary" text={text} /> : <span className="flex-1" />}
      {badge ? (
        <Truncated
          className="block max-w-[12rem] shrink-0 rounded-full border border-border px-2 py-0.5 text-[11px] font-semibold text-muted-foreground"
          text={badge}
        />
      ) : null}
    </div>
  );
}
