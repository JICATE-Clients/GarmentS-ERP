import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Truncated } from "@/components/ui/truncated";

/*
 * The colourful Repair report (user 2026-12-03, artifact "Help & Repairs Reports
 * — colourful UI"): every section owns one hue. Fixed hues, not theme tones: the
 * New look re-points --info to navy and --success to olive, which is what made
 * the old tiles muddy. White text reads on each of them (4.5:1 or better), and a
 * card's ground is its hue mixed into --surface, so dark mode needs no second set.
 * No hooks here: server-rendered.
 */
export const HUE = {
  blue: "#1d66cf",
  violet: "#6a45d8",
  teal: "#08776f",
  amber: "#a85800",
  red: "#cc2d38",
  green: "#0b7a38",
} as const;
export type Hue = keyof typeof HUE;

/** The brighter sibling a card's ground is mixed from: the dark HUEs turn grey when thinned. */
const TINT: Record<Hue, string> = {
  blue: "#257de0",
  violet: "#7c52f0",
  teal: "#00c29f",
  amber: "#ffb000",
  red: "#f5424f",
  green: "#2bbf4e",
};

export function ColourTile({
  label,
  value,
  notes,
  hue,
  icon: Icon,
}: {
  label: string;
  value: ReactNode;
  notes: string[];
  hue: Hue;
  icon: LucideIcon;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-xl px-3.5 py-3 text-white" style={{ background: HUE[hue] }}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{label}</h3>
        <Icon aria-hidden className="size-5 shrink-0" />
      </div>
      <span className="text-[34px] font-bold leading-none">{value}</span>
      <div className="flex flex-wrap gap-1.5 text-xs font-medium">
        {notes.map((n) => (
          <span key={n} className="rounded-md bg-black/20 px-2 py-0.5">
            {n}
          </span>
        ))}
      </div>
    </section>
  );
}

export function ColourCard({
  title,
  aside,
  hue,
  icon: Icon,
  className = "",
  children,
}: {
  title: string;
  aside?: ReactNode;
  hue: Hue;
  icon: LucideIcon;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={`flex min-w-0 flex-col gap-3 rounded-xl p-3.5 text-foreground ${className}`}
      style={{ background: `color-mix(in oklab, ${TINT[hue]} 17%, var(--surface))` }}
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg text-white" style={{ background: HUE[hue] }}>
          <Icon aria-hidden className="size-[18px]" />
        </span>
        <h3 className="flex-1 whitespace-nowrap text-base font-semibold">{title}</h3>
        {aside && <span className="text-xs text-muted-foreground">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/** Label and figure on one line, the bar full width beneath — so a long
 *  "trade · place" is not squeezed beside its own bar. */
export function ColourBar({ label, value, max, hue }: { label: string; value: number; max: number; hue: Hue }) {
  const width = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 gap-y-1 text-[13px]">
      <Truncated text={label} className="min-w-0" />
      <b className="font-semibold tabular-nums">{value}</b>
      <span className="col-span-2 h-2.5 overflow-hidden rounded-full bg-surface">
        <i className="block h-full rounded-full" style={{ width: `${width}%`, background: HUE[hue] }} />
      </span>
    </div>
  );
}

export function ColourEmpty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg bg-surface px-3.5 py-2.5 text-[13px]">{children}</p>;
}
