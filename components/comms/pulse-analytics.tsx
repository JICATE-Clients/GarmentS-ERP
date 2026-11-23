"use client";

import { Fragment, useEffect, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { analyticsBackTarget } from "@/lib/comms/analytics-back";
import { hasOpenModalInDom } from "@/lib/reload-guard";
import { ArrowLeft, AtSign, ChevronDown, Clock, Download, Hourglass, Loader2, MessageCircle, ThumbsUp, Users, Zap, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { ToggleGroup } from "@/components/ui/segmented";
import { Truncated } from "@/components/ui/truncated";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/format";
import { downloadBlob } from "@/lib/data-io/download";
import {
  ANALYTICS_RANGES,
  fmtAge,
  fmtMinutes,
  pctChange,
  speedClass,
  type AnalyticsDay,
  type AnalyticsPerson,
  type PulseAnalytics,
} from "@/lib/comms/analytics";
import { initials } from "./message-body";

/**
 * Pulse ▸ Analytics (0857, user 2026-11-17: "neat aa colourful aa venum", the
 * artifact "Pulse Analytics" v2). A colour band holds the title and filters; six
 * colour-coded cards overlap it; then messages per day beside where people
 * talk, reply speed, EACH PERSON (0870, user 2026-11-18, artifact "Pulse
 * Analytics – Response Time": messages sent, usual reply and react time),
 * busiest hours beside reply time per department, the most active channels
 * beside the @mentions still waiting.
 *
 * "USUAL", NEVER "MEDIAN" (same artifact: "median reply kku padhila vera"):
 * the number is still the median — the middle reply, half faster and half
 * slower — but the operator reads the plain word. The footnote says so.
 *
 * Each metric owns one hue from the dataviz reference palette (blue, orange,
 * aqua, violet, magenta, green), with its own dark-mode step. Green / amber /
 * red are kept for reply SPEED only. The palette is scoped to `.pulse-an`, so
 * nothing outside this page changes.
 */

const PALETTE = `
.pulse-an{--c-blue:#2a78d6;--c-orange:#eb6834;--c-aqua:#1baf7a;--c-violet:#6250d6;--c-magenta:#d9578a;--c-green:#008300;--c-teal:#0e7490;
--t-blue:#e9f1fc;--t-orange:#fdeee7;--t-aqua:#e3f6ef;--t-violet:#eeecfb;--t-magenta:#fbeaf1;--t-green:#e3f3e3;--t-teal:#e0f2f7;
--v1:#f1effc;--v2:#d6d0f6;--v3:#ab9fee;--v4:#7a68e0;--v5:#4b37b8;--v0:#f4f5f9;
--fast:#0f8a57;--ok:#b87a00;--slow:#d4462f;--fast-soft:#e2f4ea;--ok-soft:#fdf2db;--slow-soft:#fde8e4;
--band-a:#2459d6;--band-b:#6250d6;--grid:#eef1f6;--tip-bg:#0f172a;--tip-fg:#f8fafc}
.dark .pulse-an{--c-blue:#3987e5;--c-orange:#d95926;--c-aqua:#199e70;--c-violet:#9085e9;--c-magenta:#d55181;--c-green:#0ca30c;--c-teal:#2aa7c7;
--t-blue:#16263d;--t-orange:#34201a;--t-aqua:#12302a;--t-violet:#221f3d;--t-magenta:#331a27;--t-green:#142c14;--t-teal:#0f2a33;
--v1:#1c1a30;--v2:#2c2657;--v3:#483d91;--v4:#6e60d4;--v5:#a99ff3;--v0:#1a1f29;
--fast:#4cc28c;--ok:#f2bd63;--slow:#f08b80;--fast-soft:#173326;--ok-soft:#3a2c10;--slow-soft:#3a1c1a;
--band-a:#1d3f99;--band-b:#3d2f94;--grid:#202835;--tip-bg:#eef2f7;--tip-fg:#0f172a}
`;

const SERIES = [
  { key: "channel", label: "Channels", color: "var(--c-blue)" },
  { key: "direct", label: "Direct chats", color: "var(--c-aqua)" },
] as const;

const SPEED_COLOR = { fast: "var(--fast)", ok: "var(--ok)", slow: "var(--slow)", none: "var(--muted-foreground)" } as const;
const SPEED_SOFT = { fast: "var(--fast-soft)", ok: "var(--ok-soft)", slow: "var(--slow-soft)", none: "var(--grid)" } as const;
const HUES = ["blue", "orange", "aqua", "violet", "magenta", "green", "teal"] as const;

const nf = new Intl.NumberFormat("en-IN");
const fmtN = (n: number) => nf.format(Math.round(n));
const shortDay = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
const total = (d: AnalyticsDay) => d.channel + d.direct;

export function PulseAnalyticsView({ data }: { data: PulseAnalytics }) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = useTransition();
  const go = (days: number, dept: string | null) => {
    const q = new URLSearchParams();
    q.set("days", String(days));
    if (dept) q.set("dept", dept);
    start(() => router.push(`${pathname}?${q.toString()}`, { scroll: false }));
  };
  // The chat (or other Pulse screen) open before Analytics; the Pulse home when
  // Analytics was opened directly. Read at click time — see analytics-back.ts.
  const back = () => router.push(analyticsBackTarget());
  /* ESCAPE IS THE SAME BACK. `document`, bubble phase: it runs before the
     app's last-layer Escape on `window` (keyboard-nav-provider.tsx), which
     would otherwise go to the Pulse home, and it stands down for anything that
     already took the key or any open dialog. */
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (hasOpenModalInDom()) return;
      e.preventDefault();
      router.push(analyticsBackTarget());
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [router]);
  const cur = data.kpis.cur;
  const prev = data.kpis.prev;
  const daily = data.daily;
  const vs = `vs previous ${data.days} days`;

  return (
    /* ITS OWN SCROLL AREA (user 2026-11-17: "analytics page scroll aaga
       matikuthu"). The Pulse frame is `overflow-hidden` so each pane scrolls
       inside itself; this page sat in it at `min-h-full`, grew past the frame
       and was clipped. `min-h-0 flex-1 overflow-y-auto` is People's shape. */
    <div className="pulse-an min-h-0 flex-1 overflow-y-auto bg-background pb-10">
      <style>{PALETTE}</style>

      {/* THE COLOUR BAND */}
      <div className="bg-[linear-gradient(120deg,var(--band-a),var(--band-b))] text-white">
        {/* FULL WIDTH (user 2026-11-18, artifact "Pulse Analytics Width", option B):
            no 1240px cap. The band keeps px-4 so its title and filters do not
            sit on the pane's edge; the cards below run edge to edge. */}
        <div className="flex flex-wrap items-end justify-between gap-3 px-4 pb-[70px] pt-5">
          <div>
            {/* ← BACK (user 2026-11-19, artifact "Pulse Analytics Back"): once
                Analytics was open there was no clear way back to the chats, and
                on a phone the chat list is hidden. One button, the same on a
                laptop and a phone (36px, a thumb's reach); Escape does the same.
                button-shape: exempt -- a white pill on the colour band, as the
                artifact draws it; a <Button> variant would paint primary on blue. */}
            <button
              type="button"
              onClick={back}
              aria-label="Back to your chats"
              title="Back to your chats"
              className="mb-2.5 inline-flex h-9 items-center gap-1.5 rounded-full bg-white/15 pl-2.5 pr-3.5 text-[13px] font-semibold text-white transition-colors hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden /> Back
            </button>
            <p className="text-xs text-white/80">
              <Link href="/comms" className="hover:underline">
                Pulse
              </Link>{" "}
              ▸ Analytics
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">Pulse Analytics</h1>
            <p className="mt-0.5 text-xs text-white/80">
              {fmtDate(data.from)} – {fmtDate(data.to)}
              {data.department ? ` · ${data.department}` : ""}
            </p>
          </div>
          {/* text-foreground: the band's white text was inherited by the Department
              box, so its words drew white on white (user 2026-11-17 screenshot). */}
          <div className="flex flex-wrap items-center gap-2 text-foreground" role="group" aria-label="Filters">
            {pending && <Loader2 className="h-4 w-4 animate-spin text-white" aria-label="Loading" />}
            <ToggleGroup
              label="Date range"
              value={String(data.days)}
              onChange={(v) => go(Number(v), data.department)}
              options={ANALYTICS_RANGES.map((d) => ({ value: String(d), label: `${d} days` }))}
            />
            <div className="w-48">
              <Select aria-label="Department" value={data.department ?? ""} onChange={(e) => go(data.days, e.target.value || null)}>
                <option value="">All departments</option>
                {data.departments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </Select>
            </div>
            <Button variant="outline" onClick={() => downloadCsv(data)}>
              <Download className="h-4 w-4" aria-hidden /> Download
            </Button>
          </div>
        </div>
      </div>

      {/* Option B: no side space at all — the cards reach both edges of the pane. */}
      <div>
        {/* SIX CARDS over the band */}
        <section aria-label="Summary" className="-mt-[50px] grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
          <Kpi icon={MessageCircle} hue="blue" label="Messages sent" value={fmtN(cur.messages)} change={pctChange(cur.messages, prev.messages)} vs={vs} spark={daily.map(total)} />
          <Kpi
            icon={Users}
            hue="orange"
            label="Active people"
            value={fmtN(cur.active)}
            unit={data.people_total ? `of ${fmtN(data.people_total)}` : undefined}
            change={pctChange(cur.active, prev.active)}
            vs={vs}
            spark={daily.map((d) => d.active)}
          />
          <Kpi
            icon={Clock}
            hue="aqua"
            label="Usual reply time"
            value={cur.median_reply == null ? "—" : fmtMinutes(cur.median_reply).replace(/ min$/, "")}
            unit={cur.median_reply != null && cur.median_reply < 60 && cur.median_reply >= 1 ? "min" : undefined}
            change={pctChange(cur.median_reply, prev.median_reply)}
            lowerIsBetter
            vs={vs}
            spark={daily.map((d) => d.median_reply)}
          />
          <Kpi
            icon={ThumbsUp}
            hue="teal"
            label="Usual react time"
            value={cur.median_react == null ? "—" : fmtMinutes(cur.median_react).replace(/ min$/, "")}
            unit={cur.median_react != null && cur.median_react < 60 && cur.median_react >= 1 ? "min" : undefined}
            change={pctChange(cur.median_react ?? null, prev.median_react ?? null)}
            lowerIsBetter
            vs={vs}
          />
          <Kpi
            icon={Zap}
            hue="violet"
            label="Replied in 1 hour"
            value={cur.within_hour == null ? "—" : String(Math.round(cur.within_hour))}
            unit={cur.within_hour == null ? undefined : "%"}
            change={pctChange(cur.within_hour, prev.within_hour)}
            vs={vs}
            spark={daily.map((d) => d.within_hour)}
          />
          <Kpi
            icon={AtSign}
            hue="magenta"
            label="@Mentions answered"
            value={cur.mentions_answered == null ? "—" : String(Math.round(cur.mentions_answered))}
            unit={cur.mentions_answered == null ? undefined : "%"}
            change={pctChange(cur.mentions_answered, prev.mentions_answered)}
            vs={vs}
            spark={daily.map((d) => d.mentions_answered)}
          />
          <Kpi icon={Hourglass} hue="green" label="Waiting on a reply" value={fmtN(data.waiting_count)} note="@mentions, 4+ working hours" />
        </section>

        <main className="mt-4 grid gap-4">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
            <Card title="Messages per day" dot="var(--c-blue)" sub="Hover a day to see the split." legend={<Legend items={SERIES.map((s) => [s.label, s.color])} />}>
              <LineChart daily={daily} />
            </Card>
            <Card title="Where people talk" dot="var(--c-orange)" sub="Share of all messages in the period.">
              <Donut daily={daily} />
            </Card>
          </div>

          <Card title="How fast people reply" dot="var(--fast)" sub="Time from a message to the first reply from someone else, counted in working hours only.">
            <Speed data={data} />
          </Card>

          <Card
            title="Each person"
            dot="var(--c-violet)"
            sub="Messages each person sent, how fast they usually reply, and how fast they react (👍, Noted…). Open a row for more."
          >
            <People data={data} />
          </Card>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
            <Card
              title="Busiest hours"
              dot="var(--c-violet)"
              sub="Messages per hour, Monday to Saturday."
              legend={
                <span className="flex items-center gap-1 text-[11.5px] text-muted-foreground" aria-hidden>
                  Quiet
                  {["--v1", "--v2", "--v3", "--v4", "--v5"].map((v) => (
                    <i key={v} className="inline-block h-2.5 w-4 rounded-sm" style={{ background: `var(${v})` }} />
                  ))}
                  Busy
                </span>
              }
            >
              <Heatmap heat={data.heat} />
            </Card>
            <Card title="Reply time by department" dot="var(--c-magenta)" sub={`Usual working minutes to the first reply. The marker is the ${data.target_minutes}-minute target.`}>
              <Departments data={data} />
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Most active channels" dot="var(--c-blue)" sub="Messages, with each channel's usual reply time.">
              <Channels data={data} />
            </Card>
            {/* "Quickest to reply" is gone: Each person ▸ Fastest reply is the same ranking. */}
            <Card title="Still waiting on a reply" dot="var(--slow)" sub="@mentions in channels with no reply after 4 working hours. Text is shown only for public channels.">
              <Waiting data={data} />
            </Card>
          </div>

          <aside aria-label="How the numbers are counted" className="rounded-2xl border border-dashed border-border bg-surface px-4 py-3.5 text-[12.5px] leading-relaxed text-muted-foreground">
            <h3 className="mb-1 text-[13px] font-semibold text-foreground">How these numbers are counted</h3>
            <ul className="list-disc space-y-0.5 pl-4">
              <li>A reply is the first message from someone else after yours, in the same chat or thread. Its time runs from your first unanswered message.</li>
              <li>
                <b className="text-foreground">Usual time</b> is the middle one of all replies (or reactions): half came faster, half slower, so one very late
                reply does not spoil it.
              </li>
              <li>React time runs from a message to a person&apos;s first emoji reaction on it (👍, ✅ …), the quick &ldquo;seen, noted&rdquo;.</li>
              <li>Reply and react time count working hours only (Monday to Saturday, 9:00 to 18:00). The target is {data.target_minutes} minutes.</li>
              <li>Channels and direct chats only; groups are not counted. Direct chats are counted, never read. System notes and deleted messages are left out.</li>
              <li>Only workspace owners and admins can open this page.</li>
            </ul>
          </aside>
        </main>
      </div>
    </div>
  );
}

/* ---------- pieces ---------- */

function Card({ title, dot, sub, legend, children }: { title: string; dot: string; sub?: string; legend?: ReactNode; children: ReactNode }) {
  return (
    <section className="grid min-w-0 content-start gap-3 rounded-2xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-heading">
            <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: dot }} />
            {title}
          </h2>
          {sub && <p className="mt-0.5 text-[12.5px] text-muted-foreground">{sub}</p>}
        </div>
        {legend}
      </div>
      {children}
    </section>
  );
}

function Legend({ items }: { items: (readonly [string, string])[] }) {
  return (
    <div className="flex flex-wrap gap-3 text-[12.5px] text-muted-foreground">
      {items.map(([l, c]) => (
        <span key={l} className="flex items-center gap-1.5">
          <i aria-hidden className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: c }} />
          {l}
        </span>
      ))}
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg bg-surface-muted px-3 py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

function Kpi({
  icon: Icon,
  hue,
  label,
  value,
  unit,
  change,
  lowerIsBetter,
  vs,
  spark,
  note,
}: {
  icon: LucideIcon;
  hue: (typeof HUES)[number];
  label: string;
  value: string;
  unit?: string;
  change?: number | null;
  lowerIsBetter?: boolean;
  vs?: string;
  spark?: (number | null)[];
  note?: string;
}) {
  const better = change == null ? null : lowerIsBetter ? change < 0 : change > 0;
  return (
    <div className="grid min-w-0 gap-1.5 rounded-2xl border border-border bg-surface px-3.5 pb-2.5 pt-3.5 shadow-[0_6px_18px_rgba(15,23,42,.06)]">
      <div className="flex items-center gap-2 text-[12.5px] font-semibold text-muted-foreground">
        <span className="grid h-7 w-7 place-items-center rounded-[9px]" style={{ background: `var(--t-${hue})`, color: `var(--c-${hue})` }}>
          <Icon className="h-4 w-4" aria-hidden />
        </span>
        {label}
      </div>
      <div className="text-[27px] font-bold tabular-nums tracking-tight text-heading">
        {value}
        {unit && <small className="ml-1 text-[13px] font-semibold text-muted-foreground">{unit}</small>}
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 text-[11px] text-muted-foreground">
          {change != null && Math.abs(change) >= 0.05 ? (
            <span
              className="mr-1 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[11.5px] font-bold tabular-nums"
              style={{ background: better ? "var(--fast-soft)" : "var(--slow-soft)", color: better ? "var(--fast)" : "var(--slow)" }}
            >
              {change > 0 ? "▲" : "▼"} {Math.abs(change).toFixed(1)}%
            </span>
          ) : null}
          {note ?? (change != null ? vs : "no earlier data")}
        </span>
        {spark && <Spark values={spark} color={`var(--c-${hue})`} />}
      </div>
    </div>
  );
}

function Spark({ values, color }: { values: (number | null)[]; color: string }) {
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] != null);
  if (pts.length < 2) return null;
  const ys = pts.map((p) => p[1]);
  const mx = Math.max(...ys);
  const mn = Math.min(...ys);
  const last = values.length - 1 || 1;
  const xy = pts.map(([i, v]) => [(i * 84) / last, 24 - ((v - mn) / Math.max(1e-9, mx - mn)) * 20]);
  const line = xy.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  return (
    <svg viewBox="0 0 84 26" className="h-[26px] w-[84px] shrink-0" aria-hidden>
      <path d={`M${xy[0][0].toFixed(1)},26 ${xy.map((p) => `L${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ")} L${xy[xy.length - 1][0].toFixed(1)},26Z`} fill={color} opacity={0.14} />
      <polyline fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" points={line} />
    </svg>
  );
}

function Tip({ left, top, children }: { left: string; top: string; children: ReactNode }) {
  return (
    <div
      className="pointer-events-none absolute z-10 -translate-x-1/2 whitespace-nowrap rounded-[9px] px-2.5 py-2 text-xs leading-relaxed shadow-lg"
      style={{ left, top, transform: "translate(-50%, calc(-100% - 12px))", background: "var(--tip-bg)", color: "var(--tip-fg)" }}
    >
      {children}
    </div>
  );
}

function LineChart({ daily }: { daily: AnalyticsDay[] }) {
  const [hover, setHover] = useState<number | null>(null);
  if (daily.every((d) => total(d) === 0)) return <Empty>No messages in this period.</Empty>;
  const W = 760, H = 260, L = 44, R = 10, T = 10, B = 26;
  const peak = Math.max(1, ...daily.flatMap((d) => [d.channel, d.direct]));
  const stepBy = peak <= 10 ? 2 : peak <= 50 ? 10 : peak <= 200 ? 50 : peak <= 1000 ? 200 : 500;
  const max = Math.ceil(peak / stepBy) * stepBy;
  const x = (i: number) => L + (i * (W - L - R)) / Math.max(1, daily.length - 1);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const path = (k: (typeof SERIES)[number]["key"]) => daily.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d[k]).toFixed(1)}`).join("");
  const every = daily.length <= 8 ? 1 : daily.length <= 31 ? 5 : 15;
  const h = hover == null ? null : daily[hover];
  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full overflow-visible"
        role="img"
        aria-label="Messages per day in channels and direct chats"
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - r.left) * W) / r.width;
          setHover(Math.max(0, Math.min(daily.length - 1, Math.round(((px - L) * Math.max(1, daily.length - 1)) / (W - L - R)))));
        }}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          {SERIES.map((s) => (
            <linearGradient key={s.key} id={`pa-g-${s.key}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={s.color} stopOpacity={0.22} />
              <stop offset="1" stopColor={s.color} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        <g className="fill-muted-foreground text-[11px]">
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <g key={f}>
              <line x1={L} x2={W - R} y1={y(max * f)} y2={y(max * f)} stroke="var(--grid)" />
              <text x={L - 8} y={y(max * f) + 4} textAnchor="end">
                {fmtN(max * f)}
              </text>
            </g>
          ))}
          {daily.map((d, i) =>
            (daily.length - 1 - i) % every === 0 ? (
              <text key={d.day} x={x(i)} y={H - 6} textAnchor="middle">
                {shortDay(d.day)}
              </text>
            ) : null,
          )}
        </g>
        {SERIES.map((s) => (
          <path key={`a-${s.key}`} d={`${path(s.key)} L${x(daily.length - 1)},${H - B} L${L},${H - B}Z`} fill={`url(#pa-g-${s.key})`} />
        ))}
        {SERIES.map((s) => (
          <path key={`l-${s.key}`} d={path(s.key)} fill="none" stroke={s.color} strokeWidth={2.2} strokeLinejoin="round" />
        ))}
        {h && hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="var(--muted-foreground)" strokeDasharray="3 3" />
            {SERIES.map((s) => (
              <circle key={s.key} cx={x(hover)} cy={y(h[s.key])} r={4.5} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
            ))}
          </g>
        )}
      </svg>
      {h && hover != null && (
        <Tip left={`${(x(hover) / W) * 100}%`} top={`${(Math.min(...SERIES.map((s) => y(h[s.key]))) / H) * 100}%`}>
          <b>{fmtDate(h.day)}</b>
          {SERIES.map((s) => (
            <div key={s.key}>
              <i className="mr-1.5 inline-block h-2 w-2 rounded-sm" style={{ background: s.color }} />
              {s.label} <b className="tabular-nums">{fmtN(h[s.key])}</b>
            </div>
          ))}
        </Tip>
      )}
    </div>
  );
}

function Donut({ daily }: { daily: AnalyticsDay[] }) {
  const parts = SERIES.map((s) => ({ ...s, v: daily.reduce((n, d) => n + d[s.key], 0) }));
  const tot = parts.reduce((n, p) => n + p.v, 0);
  if (!tot) return <Empty>No messages in this period.</Empty>;
  const R = 70, r = 48, C = 80;
  const p = (a: number, rad: number) => `${(C + rad * Math.cos(a)).toFixed(2)},${(C + rad * Math.sin(a)).toFixed(2)}`;
  const shown = parts.filter((x) => x.v > 0);
  const gap = shown.length > 1 ? 0.03 : 0;
  // Each slice starts where the ones before it end (a running sum, no mutation).
  const starts = shown.map((_, i) => -Math.PI / 2 + shown.slice(0, i).reduce((n, x) => n + (x.v / tot) * Math.PI * 2, 0));
  const arcs = shown.map((s, i) => {
    const a0 = starts[i];
    const sweep = Math.min((s.v / tot) * Math.PI * 2, Math.PI * 2 - 0.001);
    const a1 = a0 + sweep - gap;
    const big = a1 - a0 > Math.PI ? 1 : 0;
    const d = `M${p(a0, R)} A${R},${R} 0 ${big} 1 ${p(a1, R)} L${p(a1, r)} A${r},${r} 0 ${big} 0 ${p(a0, r)}Z`;
    return (
      <path key={s.key} d={d} fill={s.color}>
        <title>{`${s.label}: ${fmtN(s.v)} (${Math.round((s.v / tot) * 100)}%)`}</title>
      </path>
    );
  });
  return (
    <div className="grid items-center gap-4 sm:grid-cols-[170px_minmax(0,1fr)]">
      <svg viewBox="0 0 160 160" className="mx-auto block w-[170px]" role="img" aria-label="Share of messages in channels and direct chats">
        {arcs}
        <text x="80" y="80" textAnchor="middle" className="fill-heading text-[22px] font-bold tabular-nums">
          {tot >= 10000 ? `${(tot / 1000).toFixed(1)}k` : fmtN(tot)}
        </text>
        <text x="80" y="97" textAnchor="middle" className="fill-muted-foreground text-[11px]">
          messages
        </text>
      </svg>
      <div className="grid w-full gap-2.5">
        {parts.map((s) => (
          <div key={s.key} className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2.5 gap-y-1 text-[13px]">
            <i aria-hidden className="h-2.5 w-2.5 rounded-[3px]" style={{ background: s.color }} />
            <span>
              {s.label} <span className="text-muted-foreground">· {fmtN(s.v)}</span>
            </span>
            <b className="tabular-nums">{Math.round((s.v / tot) * 100)}%</b>
            <div className="col-span-2 col-start-2 h-1.5 overflow-hidden rounded-full" style={{ background: "var(--grid)" }}>
              <span className="block h-full rounded-full" style={{ width: `${(s.v / tot) * 100}%`, background: s.color }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Speed({ data }: { data: PulseAnalytics }) {
  const b = data.buckets;
  const n = b.under5 + b.to15 + b.to60 + b.to240 + b.over240;
  if (!n) return <Empty>No replies in this period yet.</Empty>;
  const rows = [
    { label: "Under 5 min", v: b.under5, cls: "fast" as const, op: 1 },
    { label: "5–15 min", v: b.to15, cls: "fast" as const, op: 0.65 },
    { label: "15–60 min", v: b.to60, cls: "ok" as const, op: 1 },
    { label: "1–4 hours", v: b.to240, cls: "slow" as const, op: 0.7 },
    { label: "Over 4 hours", v: b.over240, cls: "slow" as const, op: 1 },
  ];
  const pct = (v: number) => (v / n) * 100;
  const inTarget = pct(b.under5 + b.to15);
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-4">
        <span className="text-[34px] font-bold tabular-nums" style={{ color: SPEED_COLOR[inTarget >= 60 ? "fast" : inTarget >= 40 ? "ok" : "slow"] }}>
          {Math.round(inTarget)}%
        </span>
        <span className="text-[13px] text-muted-foreground">
          got a reply within <b className="text-foreground">{data.target_minutes} minutes</b> · usually{" "}
          <b className="text-foreground">{fmtMinutes(data.kpis.cur.median_reply)}</b> · {fmtN(n)} replies
          {b.over240 > 0 && ` · ${Math.round(pct(b.over240))}% waited over 4 hours`}
        </span>
      </div>
      <div className="flex h-[18px] gap-0.5 overflow-hidden rounded-full" role="img" aria-label="Replies by how long they took">
        {rows
          .filter((r) => r.v > 0)
          .map((r) => (
            <span key={r.label} className="block h-full" title={`${r.label}: ${Math.round(pct(r.v))}%`} style={{ width: `${pct(r.v)}%`, background: SPEED_COLOR[r.cls], opacity: r.op }} />
          ))}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(110px,1fr))] gap-2">
        {rows.map((r) => (
          <div key={r.label} className="grid gap-0.5 rounded-[10px] px-2.5 py-2" style={{ background: SPEED_SOFT[r.cls], color: SPEED_COLOR[r.cls] }}>
            <span className="text-[19px] font-bold tabular-nums">{Math.round(pct(r.v))}%</span>
            <span className="text-xs font-semibold">
              {r.label} · {fmtN(r.v)}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const HOURS = Array.from({ length: 12 }, (_, i) => 8 + i);

function Heatmap({ heat }: { heat: PulseAnalytics["heat"] }) {
  const [hover, setHover] = useState<[number, number] | null>(null);
  const val = DOW.map((_, di) => HOURS.map((h) => heat.find((c) => c.dow === di + 1 && c.hour === h)?.n ?? 0));
  const max = Math.max(0, ...val.flat());
  if (!max) return <Empty>No messages between 8:00 and 20:00 in this period.</Empty>;
  const step = (v: number) => (v === 0 ? "--v0" : ["--v1", "--v2", "--v3", "--v4", "--v5"][Math.min(4, Math.floor((v / max) * 5))]);
  const W = 640, H = 236, L = 40, T = 4, B = 22;
  const cw = (W - L) / 12;
  const ch = (H - T - B) / 6;
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label="Messages by weekday and hour" onPointerLeave={() => setHover(null)}>
        <g className="fill-muted-foreground text-[11px]">
          {DOW.map((d, i) => (
            <text key={d} x={L - 8} y={T + i * ch + ch / 2 + 4} textAnchor="end">
              {d}
            </text>
          ))}
          {HOURS.map((h, i) =>
            i % 2 ? null : (
              <text key={h} x={L + i * cw + cw / 2} y={H - 6} textAnchor="middle">
                {h}:00
              </text>
            ),
          )}
        </g>
        {val.map((row, di) =>
          row.map((v, hi) => (
            <rect
              key={`${di}-${hi}`}
              x={L + hi * cw + 1.5}
              y={T + di * ch + 1.5}
              width={cw - 3}
              height={ch - 3}
              rx={6}
              fill={`var(${step(v)})`}
              stroke={hover && hover[0] === di && hover[1] === hi ? "var(--foreground)" : undefined}
              strokeWidth={1.5}
              onPointerEnter={() => setHover([di, hi])}
            />
          )),
        )}
      </svg>
      {hover && (
        <Tip left={`${((L + hover[1] * cw + cw / 2) / W) * 100}%`} top={`${((T + hover[0] * ch) / H) * 100}%`}>
          <b>
            {DOW[hover[0]]} {HOURS[hover[1]]}:00–{HOURS[hover[1]] + 1}:00
          </b>
          <div>
            <span className="tabular-nums">{fmtN(val[hover[0]][hover[1]])}</span> messages
          </div>
        </Tip>
      )}
    </div>
  );
}

function Pill({ min, target }: { min: number | null; target: number }) {
  const cls = speedClass(min, target);
  return (
    <span className="whitespace-nowrap rounded-full px-2 py-0.5 text-[11.5px] font-bold tabular-nums" style={{ background: SPEED_SOFT[cls], color: SPEED_COLOR[cls] }}>
      {fmtMinutes(min)}
    </span>
  );
}

function Departments({ data }: { data: PulseAnalytics }) {
  const rows = data.by_department;
  if (!rows.length) return <Empty>No replies in this period yet.</Empty>;
  const max = Math.max(data.target_minutes * 2, ...rows.map((r) => r.median_reply ?? 0));
  return (
    <div className="grid gap-2">
      {rows.map((r, i) => {
        const hue = HUES[i % HUES.length];
        const cls = speedClass(r.median_reply, data.target_minutes);
        const dim = !!data.department && data.department !== r.name;
        return (
          <div key={r.name} className={cn("grid grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1 rounded-[10px] bg-surface-muted px-2.5 py-2", dim && "opacity-40")}>
            <span aria-hidden className="row-span-2 grid h-[34px] w-[34px] place-items-center rounded-[10px] text-xs font-extrabold text-white" style={{ background: `var(--c-${hue})` }}>
              {initials(r.name)}
            </span>
            <Truncated className="min-w-0 text-[13.5px] font-semibold" text={`${r.name} · ${fmtN(r.replies)} replies`}>
              {r.name} <span className="font-normal text-muted-foreground">· {fmtN(r.replies)} replies</span>
            </Truncated>
            <Pill min={r.median_reply} target={data.target_minutes} />
            <div className="relative col-span-2 col-start-2 h-[7px] rounded-full" style={{ background: "var(--grid)" }}>
              <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.min(100, ((r.median_reply ?? 0) / max) * 100)}%`, background: SPEED_COLOR[cls] }} />
              <em
                className="absolute -bottom-[3px] -top-[3px] w-0.5 rounded-sm bg-muted-foreground"
                style={{ left: `${(data.target_minutes / max) * 100}%` }}
                title={`Target ${data.target_minutes} min`}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

const RANK = [
  ["var(--c-orange)", "var(--t-orange)"],
  ["var(--c-blue)", "var(--t-blue)"],
  ["var(--c-violet)", "var(--t-violet)"],
] as const;

function Rank({ i }: { i: number }) {
  const [c, t] = RANK[i] ?? ["var(--muted-foreground)", "var(--surface-muted)"];
  return (
    <span className="grid h-[26px] w-[26px] place-items-center rounded-lg text-xs font-extrabold" style={{ background: t, color: c }}>
      {i + 1}
    </span>
  );
}

function Channels({ data }: { data: PulseAnalytics }) {
  const rows = data.top_channels;
  if (!rows.length) return <Empty>No channel messages in this period.</Empty>;
  const max = rows[0].messages || 1;
  return (
    <ol className="grid gap-0.5">
      {rows.map((c, i) => (
        <li key={c.id}>
          <Link href={`/comms/c/${c.id}`} className="grid grid-cols-[30px_minmax(0,1fr)_auto_auto] items-center gap-2.5 rounded-[10px] px-1.5 py-2 hover:bg-surface-muted">
            <Rank i={i} />
            <span className="grid min-w-0 gap-px">
              <Truncated className="font-semibold" text={`# ${c.name}`} />
              <small className="text-xs text-muted-foreground">
                {fmtN(c.messages)} messages · {fmtN(c.people)} {c.people === 1 ? "person" : "people"}
              </small>
            </span>
            <span aria-hidden className="h-1.5 w-[90px] overflow-hidden rounded-full max-sm:hidden" style={{ background: "var(--grid)" }}>
              <span className="block h-full rounded-full" style={{ width: `${(c.messages / max) * 100}%`, background: "var(--c-blue)" }} />
            </span>
            <Pill min={c.median_reply} target={data.target_minutes} />
          </Link>
        </li>
      ))}
    </ol>
  );
}

type PeopleSort = "sent" | "reply" | "react";
const SPEED_WORD = { fast: "Fast", ok: "OK", slow: "Slow", none: "" } as const;
const PEOPLE_FIRST = 12;
const sentOf = (p: AnalyticsPerson) => p.sent_channel + p.sent_direct;

/** A time with its word: "3 min · Fast". */
function TimePill({ min, target }: { min: number | null; target: number }) {
  const cls = speedClass(min, target);
  return (
    <span className="whitespace-nowrap rounded-full px-2.5 py-1 text-[12.5px] font-semibold tabular-nums" style={{ background: SPEED_SOFT[cls], color: SPEED_COLOR[cls] }}>
      {fmtMinutes(min)}
      {cls !== "none" && ` · ${SPEED_WORD[cls]}`}
    </span>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <div className="text-muted-foreground">{label}</div>
      <div className="text-[15px] font-bold tabular-nums">{value}</div>
    </div>
  );
}

/**
 * Each person (0870): messages sent, usual reply and react time, and the
 * @mentions waiting on them. The first 12 show; the rest are one click away.
 */
function People({ data }: { data: PulseAnalytics }) {
  const [sort, setSort] = useState<PeopleSort>("sent");
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const rows = data.people;
  if (!rows) return <Empty>Each person shows here once the 0870 database update is applied.</Empty>;
  if (!rows.length) return <Empty>Nobody sent, replied or reacted in this period.</Empty>;
  const by = (k: "median_reply" | "median_react") => (a: AnalyticsPerson, b: AnalyticsPerson) =>
    (a[k] ?? Number.POSITIVE_INFINITY) - (b[k] ?? Number.POSITIVE_INFINITY) || sentOf(b) - sentOf(a);
  const sorted = [...rows].sort(sort === "sent" ? (a, b) => sentOf(b) - sentOf(a) : by(sort === "reply" ? "median_reply" : "median_react"));
  const shown = all ? sorted : sorted.slice(0, PEOPLE_FIRST);
  const max = Math.max(1, ...rows.map(sentOf));
  const t = data.target_minutes;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5 text-xs font-semibold">
          {(["fast", "ok", "slow"] as const).map((c) => (
            <span key={c} className="rounded-full px-2.5 py-0.5" style={{ background: SPEED_SOFT[c], color: SPEED_COLOR[c] }}>
              {SPEED_WORD[c]} · {c === "fast" ? "10 min or less" : c === "ok" ? `up to ${t} min` : `over ${t} min`}
            </span>
          ))}
        </div>
        <ToggleGroup
          label="Sort people"
          value={sort}
          onChange={setSort}
          options={[
            { value: "sent", label: "Most messages" },
            { value: "reply", label: "Fastest reply" },
            { value: "react", label: "Fastest react" },
          ]}
        />
      </div>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[820px] border-collapse text-[13.5px]">
          <thead>
            <tr className="bg-[var(--table-head-bg)] text-left text-[var(--table-head-fg)]">
              <th className="px-3 py-2.5 font-semibold">Person</th>
              <th className="px-3 py-2.5 font-semibold">Messages sent</th>
              <th className="px-3 py-2.5 font-semibold">Usual reply time</th>
              <th className="px-3 py-2.5 font-semibold">Usual react time</th>
              <th className="px-3 py-2.5 text-right font-semibold">Waiting on them</th>
              <th className="w-12 px-2 py-2.5">
                <span className="sr-only">Details</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => {
              const isOpen = open === p.id;
              const sent = sentOf(p);
              const name = p.name ?? "Former user";
              return (
                <Fragment key={p.id}>
                  <tr className="border-t border-border">
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2.5">
                        <span
                          aria-hidden
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[11px] font-bold text-white"
                          style={{ background: `var(--c-${HUES[rows.indexOf(p) % HUES.length]})` }}
                        >
                          {initials(name)}
                        </span>
                        <div className="min-w-0">
                          <Truncated className="font-semibold" text={name} />
                          <div className="text-xs text-muted-foreground">{p.department}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2.5">
                        <span className="w-10 text-right font-bold tabular-nums">{fmtN(sent)}</span>
                        <span aria-hidden className="h-2 min-w-[90px] flex-1 overflow-hidden rounded-full" style={{ background: "var(--grid)" }}>
                          <span className="block h-full rounded-full" style={{ width: `${(sent / max) * 100}%`, background: "var(--c-blue)" }} />
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <TimePill min={p.median_reply} target={t} />
                    </td>
                    <td className="px-3 py-2">
                      <TimePill min={p.median_react} target={t} />
                    </td>
                    <td className={cn("px-3 py-2 text-right tabular-nums", p.waiting > 0 ? "font-bold text-[var(--slow)]" : "text-muted-foreground")}>{fmtN(p.waiting)}</td>
                    <td className="px-2 py-2 text-center">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-expanded={isOpen}
                        aria-label={`${isOpen ? "Hide" : "Show"} details for ${name}`}
                        onClick={() => setOpen(isOpen ? null : p.id)}
                      >
                        <ChevronDown className={cn("transition-transform", isOpen && "rotate-180")} aria-hidden />
                      </Button>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="bg-surface-muted">
                      <td colSpan={6} className="px-3 pb-3 pt-1 sm:pl-[54px]">
                        <div className="flex flex-wrap gap-x-7 gap-y-2 text-[13px]">
                          <Fact label="In channels" value={fmtN(p.sent_channel)} />
                          <Fact label="In direct chats" value={fmtN(p.sent_direct)} />
                          <Fact label="Replies" value={fmtN(p.replies)} />
                          <Fact label="Quickest reply" value={fmtMinutes(p.fastest_reply)} />
                          <Fact label="Slowest reply" value={fmtMinutes(p.slowest_reply)} />
                          <Fact label="Reactions given" value={fmtN(p.reactions)} />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > PEOPLE_FIRST && (
        <div>
          <Button variant="ghost" onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${fmtN(rows.length)} people`}
          </Button>
        </div>
      )}
    </>
  );
}

function Waiting({ data }: { data: PulseAnalytics }) {
  if (!data.waiting.length) return <Empty>Nothing is waiting. Every @mention got a reply within 4 working hours.</Empty>;
  return (
    <div className="grid gap-2">
      {data.waiting.map((w) => {
        const slow = w.work_minutes >= 8 * 60;
        return (
          <Link
            key={`${w.conversation_id}-${w.at}-${w.to}`}
            href={`/comms/c/${w.conversation_id}`}
            className="grid grid-cols-[4px_minmax(0,1fr)_auto] items-center gap-3 rounded-[10px] bg-surface-muted py-2.5 pr-3 hover:bg-border/60"
          >
            <span aria-hidden className="self-stretch rounded-r-[3px]" style={{ background: slow ? "var(--slow)" : "var(--ok)" }} />
            <div className="min-w-0">
              <b className="text-[13px]">{`# ${w.name}`}</b>{" "}
              <small className="text-xs text-muted-foreground">
                · {w.from ?? "Someone"} → @{w.to ?? "someone"}
              </small>
              {w.excerpt && <Truncated className="mt-0.5 block text-[13px] text-muted-foreground" text={w.excerpt} />}
            </div>
            <span
              className="whitespace-nowrap rounded-full px-2 py-0.5 text-[11.5px] font-bold"
              style={{ background: slow ? "var(--slow-soft)" : "var(--ok-soft)", color: slow ? "var(--slow)" : "var(--ok)" }}
            >
              {fmtAge(w.at, data.to)}
            </span>
          </Link>
        );
      })}
    </div>
  );
}

/* ---------- download ---------- */

function downloadCsv(data: PulseAnalytics) {
  const esc = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines: unknown[][] = [
    ["Pulse Analytics", `${fmtDate(data.from)} to ${fmtDate(data.to)}`, data.department ?? "All departments"],
    [],
    ["Day", "Channels", "Direct chats", "Active people", "Median reply (working min)", "Replied in 1 hour %", "@Mentions answered %"],
    ...data.daily.map((d) => [fmtDate(d.day), d.channel, d.direct, d.active, d.median_reply, d.within_hour, d.mentions_answered]),
    [],
    ["Department", "Replies", "Median reply (working min)", "Messages"],
    ...data.by_department.map((d) => [d.name, d.replies, d.median_reply, d.messages]),
    [],
    ["Channel", "Messages", "People", "Median reply (working min)"],
    ...data.top_channels.map((c) => [`#${c.name}`, c.messages, c.people, c.median_reply]),
    [],
    ["Person", "Department", "Sent in channels", "Sent in direct chats", "Replies", "Usual reply (working min)", "Reactions", "Usual react (working min)", "Waiting on them"],
    ...(data.people ?? []).map((p) => [p.name, p.department, p.sent_channel, p.sent_direct, p.replies, p.median_reply, p.reactions, p.median_react, p.waiting]),
  ];
  const csv = lines.map((r) => r.map(esc).join(",")).join("\r\n");
  downloadBlob(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }), `pulse-analytics-${data.days}d.csv`);
}
