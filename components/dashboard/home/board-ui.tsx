import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { Truncated } from "@/components/ui/truncated";
import { cn } from "@/lib/utils";
import type { DashboardTone } from "@/lib/dashboard/types";
import type { ActivityRow, BoardTile, FlowStep, Got, Mood, NoPoRow, RingSlice, StoreRow, TopSupplier, WeekBar } from "@/lib/dashboard/home/types";
import { fmtAgo, fmtCompactInr } from "@/lib/dashboard/format";
import { Icon } from "../icon";
import { toneVar } from "../tone";
import { GlassRing } from "./glass-ring";

/**
 * HOME'S LOOK (user 2026-12-03: "see our existing HR dashboard … I am expecting like that but
 * not same"). Taken from HR: a colour banner, small figure cards, one wide chart with a ring
 * beside it, then rows of three sections, each with its own soft colour, a round icon and a
 * short line under its name. Not taken: the purple, the coloured line along a card's edge, the
 * 3D pictures. Home is Raagam's blue and green.
 *
 * SIZES ARE UNEVEN ON PURPOSE (same day: "same width and height … give some uneven look"), the
 * outer edges and the 20px gaps are not: see `HomeSections`. List rows are 42px everywhere. Text is 14px for what
 * is read and 12px for what explains it, in pixels so the compact text setting cannot split them.
 * Pure views over data the server already read: nothing here fetches.
 */

export type SectionKey = "weeks" | "steps" | "nopo" | "flow" | "deliveries" | "stores" | "suppliers" | "activity";

/** The lower six: a wide, a narrow and a medium column, the taller section changing sides. */
const COLUMNS: { width: string; sections: [SectionKey, SectionKey]; tall: SectionKey }[] = [
  { width: "@min-[64rem]:flex-[5]", sections: ["nopo", "flow"], tall: "flow" },
  { width: "@min-[64rem]:flex-[3]", sections: ["deliveries", "stores"], tall: "deliveries" },
  { width: "@min-[64rem]:flex-[4]", sections: ["suppliers", "activity"], tall: "activity" },
];

/** Where each section sits; the page and its loading screen both draw from this. */
export function HomeSections({ card }: { card: (key: SectionKey) => ReactNode }) {
  // Empty = a section this person has no access to; its neighbours take the room.
  const cell = "grid min-w-0 grid-cols-1 empty:hidden";
  return (
    <>
      {/* The second one is as wide as the medium column under it. */}
      <div className="flex flex-col gap-5 @min-[42rem]:flex-row">
        <div className={cn(cell, "@min-[42rem]:flex-[1000_1_0%]")}>{card("weeks")}</div>
        <div className={cn(cell, "@min-[42rem]:flex-[1_1_calc((100%-2.5rem)/3)]")}>{card("steps")}</div>
      </div>
      <div className="flex flex-col gap-5 @min-[64rem]:flex-row">
        {COLUMNS.map((c) => (
          <div
            key={c.tall}
            className={cn("flex min-w-0 flex-col gap-5 not-has-[>:not(:empty)]:hidden @min-[42rem]:flex-row @min-[64rem]:flex-col", c.width)}
          >
            {c.sections.map((k) => (
              <div key={k} className={cn(cell, "@min-[42rem]:flex-1 @min-[64rem]:flex-none", k === c.tall && "@min-[64rem]:grow")}>
                {card(k)}
              </div>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

const colour = (c: string) => ({ "--c": c }) as CSSProperties;
/** The section's own colour, dark enough to read. */
const INK = "text-[color-mix(in_srgb,var(--c)_72%,var(--heading))]";

const MOOD_CHIP: Record<Mood, string> = { good: "bg-success-soft text-success", bad: "bg-danger-soft text-danger", plain: "bg-surface text-foreground" };

function Badge({ icon, className }: { icon: string; className?: string }) {
  return (
    <span
      className={cn(
        "grid size-9 shrink-0 place-items-center rounded-full bg-[linear-gradient(145deg,color-mix(in_srgb,var(--c)_72%,white),var(--c))] text-white shadow-[0_6px_12px_-5px_var(--c)]",
        className,
      )}
      aria-hidden
    >
      <Icon name={icon} className="size-[18px]" />
    </span>
  );
}

/* ---- Banner ---- */

/** How a garment is made: yarn, fabric, stitching, the T-shirt, the packed carton, on one thread. Decoration only. */
function MakingScene() {
  return (
    <svg viewBox="0 0 452 100" className="hidden h-[100px] w-[452px] shrink-0 @min-[80rem]:block" aria-hidden>
      <path d="M4 92H448" stroke="#fff" strokeOpacity=".45" strokeWidth="3" strokeLinecap="round" />
      <path d="M34 20C46-4 78 2 96 26s44 34 70 8 50-30 78-18" fill="none" stroke="#ffd166" strokeWidth="2" strokeLinecap="round" />
      {/* Yarn cone */}
      <path d="M28 18h12l2 10H26Z" fill="#fff" />
      <path d="M25 26h18l13 64H12Z" fill="#ffd166" />
      <path d="m23 38 22 6M21 48l27 7M19 59l31 8M16 71l37 9" stroke="#d99a1c" strokeWidth="2" strokeLinecap="round" />
      <path d="M36 26h7l13 64H44Z" fill="#8a5a00" fillOpacity=".16" />
      {/* Fabric roll */}
      <path d="M98 48h58a21 21 0 0 1 0 42H98Z" fill="#6fd083" />
      <path d="M98 74h72a21 21 0 0 1-14 16H98Z" fill="#0d5a2a" fillOpacity=".2" />
      <ellipse cx="98" cy="69" rx="13" ry="21" fill="#c9f2d1" />
      <ellipse cx="98" cy="69" rx="8" ry="13" fill="none" stroke="#3da356" strokeWidth="2" />
      <ellipse cx="98" cy="69" rx="3" ry="5" fill="#2c7a41" />
      {/* Sewing machine */}
      <path d="M239 14h12v12h-12Z" fill="#ffd166" />
      <path d="M206 58V40q0-14 14-14h42q14 0 14 14v42h-24V52h-28v6Z" fill="#fff" />
      <path d="M264 26q12 1 12 14v42h-12Z" fill="#0b4a73" fillOpacity=".16" />
      <path d="M215 58v20" stroke="#dbe7ef" strokeWidth="3" strokeLinecap="round" />
      <circle cx="279" cy="44" r="8" fill="#ff8f7d" />
      <circle cx="279" cy="44" r="3" fill="#fff" />
      <path d="M200 76h38v6h-38Z" fill="#6fd083" />
      <rect x="194" y="81" width="92" height="10" rx="3" fill="#d5e4ee" />
      {/* T-shirt */}
      <path d="M326 28c5 8 17 8 22 0l20 11-8 17-8-4v38h-30V52l-8 4-8-17Z" fill="#8fd2ff" />
      <path d="M342 33c2-1 4-3 6-5l20 11-8 17-8-4v38h-10Z" fill="#06466f" fillOpacity=".14" />
      {/* Packed carton */}
      <path d="M390 46h52v44h-52Z" fill="#e9b97c" />
      <path d="m390 46 8-12h36l8 12Z" fill="#f6d3a3" />
      <path d="M411 34h10l1 26h-12Z" fill="#fff" fillOpacity=".75" />
      <path d="M396 74h16M396 80h10" stroke="#8d5a20" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function Banner({ title, line, children }: { title: string; line: ReactNode; children: ReactNode }) {
  return (
    <header className="flex min-h-[132px] flex-wrap items-center justify-between gap-x-8 gap-y-3 rounded-2xl bg-[radial-gradient(60%_190%_at_100%_0,#4aa544,transparent_70%),linear-gradient(115deg,#07466f,#0677b6)] px-6 py-4 text-white shadow-[0_14px_28px_-16px_#07466f]">
      <div className="min-w-0">
        <h1 className="text-[24px] font-semibold leading-8 text-white">{title}</h1>
        {/* The pieces inside draw in the app's own text colours; on the banner those are white. */}
        <div
          className="mt-1 flex flex-wrap items-center gap-x-4 text-[14px] leading-5 text-white"
          style={{ "--muted-foreground": "#e3f0f8", "--success": "#a6ec9d", "--primary": "#ffffff" } as CSSProperties}
        >
          {line}
        </div>
      </div>
      <MakingScene />
      {children}
    </header>
  );
}

/* ---- Figures ---- */

export function TileRow({ tiles }: { tiles: Got<BoardTile>[] }) {
  // A figure the person may not see is left out, and the rest close up.
  const shown = tiles.filter((g) => g.ok || g.reason !== "access");
  return (
    <div className="grid grid-cols-2 gap-4 @min-[56rem]:grid-cols-4">
      {shown.map((g, i) =>
        g.ok ? (
          <Tile key={g.data.key} t={g.data} />
        ) : (
          <div key={i} data-panel className="rounded-2xl p-4 text-[14px] text-muted-foreground">
            Could not load: {g.message ?? "error"}
          </div>
        ),
      )}
    </div>
  );
}

function Tile({ t }: { t: BoardTile }) {
  return (
    <Link href={t.href} data-panel="figure" className="block min-w-0 rounded-2xl px-4 py-3" style={colour(markColour(t.tone))}>
      <span className="flex items-center justify-between gap-2">
        <span className="min-w-0">
          <Truncated text={t.label} className="block text-[14px] leading-5 text-muted-foreground" />
          <span className="block text-[24px] font-semibold leading-8 tabular-nums text-heading">{t.value}</span>
        </span>
        <Badge icon={t.icon} className="size-10" />
      </span>
      <span className="mt-1 flex items-center gap-2 text-[12px] leading-5 text-muted-foreground">
        {t.line && <span className={cn("shrink-0 rounded-md px-1.5 font-semibold tabular-nums", MOOD_CHIP[t.mood ?? "plain"])}>{t.line}</span>}
        {t.note && <Truncated text={t.note} />}
      </span>
    </Link>
  );
}

/* ---- Section ---- */

export type SectionLook = { title: string; note: string; icon: string; colour: string; href?: string; link?: string };

export function BoardCard({ look, children }: { look: SectionLook; children: ReactNode }) {
  return (
    <section data-panel className="flex min-h-[288px] min-w-0 flex-col rounded-2xl px-5 pb-4 pt-3.5" style={colour(look.colour)}>
      <header className="mb-2.5 flex shrink-0 items-center gap-3">
        <Badge icon={look.icon} />
        <div className="min-w-0 flex-1">
          <h2 className={cn("truncate text-[14px] font-semibold leading-5", INK)}>{look.title}</h2>
          <Truncated text={look.note} className="block text-[12px] leading-4 text-muted-foreground" />
        </div>
        {look.href && (
          <Link href={look.href} className={cn("shrink-0 text-[12px] font-semibold hover:underline", INK)}>
            {look.link ?? "View all"}
          </Link>
        )}
      </header>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="m-auto text-center text-[14px] text-muted-foreground">{children}</p>;

/* ---- Lists ---- */

const LIST = "border-t border-border text-[14px] leading-5";
const ROW = "flex h-[42px] items-center gap-3 border-b border-border last:border-0";

/** A name, its figure, and a bar under both. */
function Bars({ rows }: { rows: { name: string; value: string; pct: number }[] }) {
  return (
    <ul className={LIST}>
      {rows.map((r) => (
        <li key={r.name} className="flex h-[42px] flex-col justify-center gap-1">
          <span className="flex items-baseline justify-between gap-3">
            <Truncated text={r.name} className="min-w-0" />
            <span className="shrink-0 font-semibold tabular-nums">{r.value}</span>
          </span>
          <span className="block h-1.5 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--c)_14%,transparent)]">
            <span className="block h-full rounded-full bg-[var(--c)]" style={{ width: `${Math.min(r.pct, 100)}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

export function StoresView({ rows }: { rows: StoreRow[] }) {
  if (!rows.length) return <Empty>No stores yet.</Empty>;
  return <Bars rows={rows.map((r) => ({ name: r.name, value: `${r.items} item${r.items === 1 ? "" : "s"}`, pct: r.share }))} />;
}

export function SuppliersView({ rows }: { rows: TopSupplier[] }) {
  if (!rows.length) return <Empty>No purchase orders placed yet.</Empty>;
  return <Bars rows={rows.map((r) => ({ name: r.vendor, value: r.value, pct: r.share }))} />;
}

export function NoPoView({ rows }: { rows: NoPoRow[] }) {
  if (!rows.length) return <Empty>Every order due soon has a PO.</Empty>;
  return (
    <ul className={LIST}>
      {rows.map((r) => (
        <li key={r.key} className={ROW}>
          <Link href={r.href} className="w-16 shrink-0 font-semibold hover:underline">
            {r.reNo}
          </Link>
          <Truncated text={r.buyer} className="min-w-0 flex-1 text-muted-foreground" />
          <span className="shrink-0 tabular-nums">{r.pcs} pcs</span>
          <span className={cn("shrink-0 w-24 rounded-md px-2 text-center text-[12px] font-semibold tabular-nums", r.late ? "bg-danger-soft text-danger" : "bg-surface-muted text-foreground")}>
            {r.ships}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** One colour a step: costing, order, supplier, store. */
const STEP_COLOURS = ["#8b4fc9", "#0b84cf", "#e08a12", "#25a552"];

/** A glass bar a step, its icon at the foot, the icons joined in the order the work moves. */
export function FlowView({ steps }: { steps: FlowStep[] }) {
  // A step this person may not see holds "—": no bar, never a zero.
  const max = Math.max(1, ...steps.map((s) => Number(s.value) || 0));
  return (
    <ol className="relative grid flex-1 grid-cols-4 border-t border-border pt-8 text-center">
      <span className="absolute inset-x-[12.5%] bottom-[58px] border-t-2 border-dashed border-border-strong" aria-hidden />
      {steps.map((s, i) => {
        const c = STEP_COLOURS[i % STEP_COLOURS.length];
        return (
          <li key={s.label} className="min-w-0" style={colour(c)}>
            <Link href={s.href} className="group relative flex h-full flex-col items-center">
              <span className="flex w-full flex-1 items-end justify-center">
                <span className="relative w-10 rounded-t-lg" style={{ ...glassBar(c), height: `${((Number(s.value) || 0) / max) * 100}%` }}>
                  <span className="absolute bottom-full left-1/2 mb-0.5 -translate-x-1/2 text-[16px] font-semibold leading-5 tabular-nums text-heading">{s.value}</span>
                </span>
              </span>
              <Badge icon={s.icon} className="mb-1 mt-1.5" />
              <span className="text-[14px] font-medium leading-5 group-hover:underline">{s.label}</span>
              <span className="whitespace-nowrap text-[12px] leading-4 text-muted-foreground">{s.note}</span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

export function ActivityView({ rows }: { rows: ActivityRow[] }) {
  if (!rows.length) return <Empty>Nothing recorded recently.</Empty>;
  return (
    <ul className={cn(LIST, "flex flex-1 flex-col")}>
      {rows.map((r) => (
        <li key={r.key} className={cn(ROW, "h-auto max-h-14 min-h-[42px] flex-1")}>
          <Link href={r.href ?? "/"} className="min-w-0 flex-1 hover:underline">
            <Truncated text={r.title} className="block" />
          </Link>
          <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{fmtAgo(r.at)}</span>
        </li>
      ))}
    </ul>
  );
}

/* ---- Ring ---- */

/**
 * The design's own green and amber for CHART MARKS. The status tokens are text colours, dark
 * enough to read at 13px, and a ring drawn in them looks brown and olive. "muted" is the part
 * not started: a grey arc.
 */
const MARK: Partial<Record<DashboardTone, string>> = { success: "#22a652", warning: "#f2a516", danger: "#e0423f", muted: "var(--border-strong)" };
const markColour = (t: DashboardTone) => MARK[t] ?? toneVar(t);

export function RingView({ centre, slices, total }: { centre: { label: string; value: string; sub: string }; slices: RingSlice[]; total: number }) {
  if (!total) return <Empty>Nothing to show yet.</Empty>;
  return <GlassRing centre={centre} rows={slices.map((s) => ({ label: s.label, color: markColour(s.tone), count: s.count }))} />;
}

/* ---- Weekly bars ---- */

/** The next round step up, so the gridlines land on figures a person reads. */
function axisTop(max: number): number {
  const p = 10 ** Math.floor(Math.log10(max));
  return ([1, 2, 4, 8, 10].find((m) => m * p >= max) ?? 10) * p;
}

const GRIDLINES = [4, 3, 2, 1, 0];
const SERIES = [
  { key: "placed", label: "POs placed", c: "#0b84cf" },
  { key: "received", label: "Goods received", c: "#25a552" },
] as const;
/** A glass bar: its colour at the top, clearer at the foot, a light edge and a soft glow. */
const glassBar = (c: string): CSSProperties => ({
  background: `linear-gradient(90deg, rgb(255 255 255 / 0.38), transparent 50%), linear-gradient(${c}, color-mix(in srgb, ${c} 50%, transparent))`,
  boxShadow: `inset 0 0 0 1px rgb(255 255 255 / 0.45), 0 0 14px -2px color-mix(in srgb, ${c} 60%, transparent)`,
});

export function WeeksView({ weeks }: { weeks: WeekBar[] }) {
  const max = Math.max(...weeks.flatMap((w) => [w.placed, w.received]));
  if (!max) return <Empty>Nothing bought or received in {weeks.length} weeks.</Empty>;
  const top = axisTop(max);
  const cols = { gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` };
  return (
    <>
      <ul className="flex gap-5 border-t border-border pt-2.5 text-[12px] leading-4">
        {SERIES.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            <span className="size-2.5 rounded-full" style={{ background: s.c }} aria-hidden />
            {s.label}
          </li>
        ))}
      </ul>
      <div className="mt-5 grid flex-1 grid-cols-[1.5rem_1fr] text-[12px] tabular-nums text-muted-foreground">
        <div className="-mt-2 mb-4 flex flex-col justify-between leading-4">
          {GRIDLINES.map((i) => (
            <span key={i}>{Number(((top * i) / 4 / 100_000).toFixed(2))}</span>
          ))}
        </div>
        <div className="flex flex-col">
          <div className="relative flex-1">
            <div className="absolute inset-0 flex flex-col justify-between" aria-hidden>
              {GRIDLINES.map((i) => (
                <span key={i} className="h-px bg-border" />
              ))}
            </div>
            <div className="absolute inset-0 grid" style={cols}>
              {weeks.map((w) => (
                <div key={w.label} className="flex h-full items-end justify-center gap-1.5">
                  {SERIES.map(
                    (s) =>
                      w[s.key] > 0 && (
                        <span
                          key={s.key}
                          className="relative w-10 max-w-[42%] rounded-t-lg"
                          style={{ ...glassBar(s.c), height: `${(w[s.key] / top) * 100}%` }}
                          title={`${s.label} ${fmtCompactInr(w[s.key])}`}
                        >
                          <span className="absolute bottom-full left-1/2 mb-1 -translate-x-1/2 rounded-md bg-surface px-1.5 font-semibold leading-4 text-foreground">
                            {Number((w[s.key] / 100_000).toFixed(1)) || "<0.1"}
                          </span>
                        </span>
                      ),
                  )}
                </div>
              ))}
            </div>
          </div>
          <div className="grid h-6 items-end text-center leading-4" style={cols}>
            {weeks.map((w) => (
              <span key={w.label}>{w.label}</span>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
