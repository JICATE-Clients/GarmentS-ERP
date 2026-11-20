import Link from "next/link";
import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { Truncated } from "@/components/ui/truncated";
import { cn } from "@/lib/utils";
import type { DashboardTone } from "@/lib/dashboard/types";
import type { BarRow, Got, KpiTile, Mood, NeedItem } from "@/lib/dashboard/home/types";
import { CardTitle } from "../card-title";
import { Sparkline } from "../charts";
import { TILE } from "../tile";
import { PreviewTrigger } from "./preview";

/**
 * The Home cards' visual parts (plan v3). Server-safe and hook-free: every card is
 * drawn on the server, as the rest of the dashboard is. Colour carries a status only —
 * red late / blocked, amber due / look, green done; everything neutral is the primary.
 */

export const MOOD_VAR: Record<Mood, string> = {
  bad: "var(--danger)",
  warn: "var(--warning)",
  good: "var(--success)",
  plain: "var(--primary)",
};

export const MOOD_TONE: Record<Mood, DashboardTone> = { bad: "danger", warn: "warning", good: "success", plain: "primary" };

const MOOD_SOFT: Record<Mood, string> = {
  bad: "bg-danger-soft text-danger",
  warn: "bg-warning-soft text-warning",
  good: "bg-success-soft text-success",
  plain: "bg-primary-soft text-primary",
};

/** One Home card: the dashboard's card header, a body, an optional finding line. */
export function HomeCard({
  title,
  sub,
  icon,
  tone = "primary",
  aside,
  finding,
  findingMood = "warn",
  className,
  children,
}: {
  title: string;
  sub?: string;
  icon?: string;
  tone?: DashboardTone;
  aside?: ReactNode;
  /** One sentence stating what the card shows — the finding, not a caption. */
  finding?: string | null;
  findingMood?: Mood;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card className={cn(TILE, "flex min-w-0 flex-col overflow-hidden", className)}>
      <div className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-2">
        <CardTitle title={title} subtitle={sub} icon={icon} tone={tone} />
        {aside}
      </div>
      <div className="min-h-0 flex-1 px-4 pb-3">{children}</div>
      {finding && (
        <p className={cn("mx-4 mb-3.5 rounded-lg px-3 py-2 text-xs leading-snug", MOOD_SOFT[findingMood], "text-foreground")}>{finding}</p>
      )}
    </Card>
  );
}

/** A card's body when it has no data — said plainly, never drawn as zero. */
export function GotGate<T>({ got, children }: { got: Got<T>; children: (data: T) => ReactNode }) {
  if (got.ok) return <>{children(got.data)}</>;
  return (
    <p className="py-6 text-center text-sm text-muted-foreground">
      {got.reason === "access" ? "You do not have access to this." : `Could not load this: ${got.message ?? "unknown error"}`}
    </p>
  );
}

export function CardLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="shrink-0 text-xs font-medium text-primary hover:underline">
      {children}
    </Link>
  );
}

/* ------------------------------------------------------------------ *
 * Needs-you strip + KPI tiles
 * ------------------------------------------------------------------ */

export function NeedsStrip({ items }: { items: NeedItem[] }) {
  if (!items.length) return null;
  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4 xl:grid-cols-5">
      {items.map((n) => {
        const mood: Mood = n.count ? n.mood : "good";
        return (
          <PreviewTrigger key={n.key} title={`${n.count} ${n.label}`} href={n.href} rows={n.preview} className={cn("rounded-[14px] px-3 py-2.5 transition-shadow hover:shadow-md", MOOD_SOFT[mood])}>
            <span className="flex items-center gap-2.5">
              <span className="text-[22px] font-bold leading-none tabular-nums">{n.count}</span>
              <span className="min-w-0 text-[12.5px] leading-tight text-foreground">{n.label} →</span>
            </span>
          </PreviewTrigger>
        );
      })}
    </div>
  );
}

export function KpiTiles({ tiles }: { tiles: Got<KpiTile[]>[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-5">
      {tiles.map((g, i) =>
        g.ok ? (
          g.data.map((k) => <Kpi key={k.key} k={k} />)
        ) : (
          <Card key={`e${i}`} className={cn(TILE, "p-4 text-xs text-muted-foreground")}>
            {g.reason === "access" ? "No access to this figure." : `Could not load: ${g.message ?? "error"}`}
          </Card>
        ),
      )}
    </div>
  );
}

function Kpi({ k }: { k: KpiTile }) {
  return (
    <Card className={cn(TILE, "min-w-0 overflow-hidden")}>
      <PreviewTrigger title={k.label} href={k.href} rows={k.preview} className="h-full rounded-[20px] p-4 hover:bg-surface-muted/60">
        <span className="block truncate text-xs font-medium text-muted-foreground">{k.label}</span>
        <span className="mt-1 block text-[26px] font-bold leading-none tracking-tight tabular-nums" style={{ color: k.mood && k.mood !== "plain" ? MOOD_VAR[k.mood] : "var(--heading)" }}>
          {k.value}
        </span>
        <span className="mt-2 block h-[34px]">{k.spark && k.spark.some((v) => v > 0) ? <Sparkline values={k.spark} tone="primary" /> : null}</span>
        <span className="mt-1 block truncate text-[11.5px] text-muted-foreground">
          {k.delta ? <span className={k.delta.good ? "font-semibold text-success" : "font-semibold text-danger"}>{k.delta.text}</span> : k.note}
        </span>
      </PreviewTrigger>
    </Card>
  );
}

/* ------------------------------------------------------------------ *
 * Bars, donut legend, columns
 * ------------------------------------------------------------------ */

/** Horizontal bars as HTML rows; `max` sets the full-width value, `marker` a reference line. */
export function Bars({ rows, max, empty }: { rows: BarRow[]; max?: number; empty: string }) {
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  const top = max ?? Math.max(1, ...rows.map((r) => r.value), ...rows.map((r) => r.marker ?? 0));
  return (
    <ul className="grid gap-2 text-[12.5px]">
      {rows.map((r) => {
        const inner = (
          <>
            <Truncated text={r.label} className="text-foreground" />
            <span className="relative h-3.5 overflow-hidden rounded-[5px] bg-primary-soft">
              <span className="absolute inset-y-0 left-0 rounded-[5px]" style={{ width: `${Math.min((r.value / top) * 100, 100)}%`, background: MOOD_VAR[r.mood] }} />
              {r.marker != null && <span className="absolute -inset-y-0.5 w-0.5 bg-heading" style={{ left: `${(r.marker / top) * 100}%` }} aria-hidden />}
            </span>
            <span className="whitespace-nowrap text-right font-semibold tabular-nums text-heading">{r.display}</span>
          </>
        );
        const cls = "grid grid-cols-[minmax(5rem,0.9fr)_minmax(0,1.6fr)_auto] items-center gap-2.5";
        return (
          <li key={r.key}>
            {r.href ? (
              <Link href={r.href} className={cn(cls, "hover:opacity-80")}>
                {inner}
              </Link>
            ) : (
              <div className={cls}>{inner}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function Pill({ mood, children }: { mood: Mood; children: ReactNode }) {
  return <span className={cn("whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-semibold", MOOD_SOFT[mood])}>{children}</span>;
}

/** A list row: lead · main (+ sub) · trailing, the whole row a link when it has one. */
export function ListRow({ href, lead, main, sub, trail }: { href?: string | null; lead?: ReactNode; main: string; sub?: string; trail?: ReactNode }) {
  const body = (
    <>
      {lead}
      <span className="min-w-0 flex-1">
        <Truncated text={main} className="block text-[13px] text-heading" />
        {sub && <Truncated text={sub} className="block text-[11.5px] text-muted-foreground" />}
      </span>
      {trail}
    </>
  );
  const cls = "flex items-center gap-2.5 py-2";
  return <li className="border-b border-border/60 last:border-0">{href ? <Link href={href} className={cn(cls, "hover:text-primary")}>{body}</Link> : <div className={cls}>{body}</div>}</li>;
}
