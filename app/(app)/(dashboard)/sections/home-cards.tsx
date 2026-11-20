import type { ReactNode } from "react";
import {
  homeActivity,
  homeApprovals,
  homeBudget,
  homeCash,
  homeInbound,
  homeKpis,
  homeNeeds,
  homePipeline,
  homeReady,
  homeRisk,
  homeShip,
  homeStock,
  homeSuppliers,
  homeTasks,
  homeTrend,
} from "@/lib/dashboard/home/service";
import type { CardKey, Lens } from "@/lib/dashboard/home/lens";
import type { DashboardCaps } from "@/lib/dashboard/types";
import type { TaskRow, TrendData } from "@/lib/dashboard/home/types";
import { fmtCompactInr, fmtAgo } from "@/lib/dashboard/format";
import { DonutChart } from "@/components/dashboard/charts";
import { Bars, CardLink, GotGate, HomeCard, KpiTiles, ListRow, MOOD_TONE, MOOD_VAR, NeedsStrip, Pill } from "@/components/dashboard/home/ui";

/**
 * THE HOME CARDS (plan v3). One async server component per card, each awaited inside its
 * own `<Suspense>` by the page, so a slow read stalls one card rather than the dashboard.
 * Kept out of page.tsx: a suspended child written in the page's own body would not stream.
 */

export async function HomeCardFor({ card, lens, caps }: { card: CardKey; lens: Lens; caps: DashboardCaps }): Promise<ReactNode> {
  switch (card) {
    case "trend":
      return <TrendCard lens={lens} />;
    case "budget":
      return <BudgetCard />;
    case "cash":
      return <CashCard caps={caps} />;
    case "risk":
      return <RiskCard lens={lens} />;
    case "approvals":
      return <ApprovalsCard />;
    case "pipeline":
      return <PipelineCard lens={lens} />;
    case "ship":
      return <ShipCard lens={lens} />;
    case "ready":
      return <ReadyCard lens={lens} />;
    case "tasks":
      return <TasksCard lens={lens} />;
    case "suppliers":
      return <SuppliersCard />;
    case "activity":
      return <ActivityCard caps={caps} />;
    case "stock":
      return <StockCard />;
    case "inbound":
      return <InboundCard />;
  }
}

/* ---------------- Trend ---------------- */

const SERIES = [
  { key: "orders", label: "Orders booked", colour: "var(--primary)" },
  { key: "po", label: "PO raised", colour: "var(--warning)" },
  { key: "grn", label: "Goods received", colour: "var(--success)" },
] as const;

async function TrendCard({ lens }: { lens: Lens }) {
  const got = await homeTrend(lens);
  return (
    <HomeCard title="Selling, buying, receiving" sub="Value by week, last 12 weeks · ₹" icon="trending-up" finding={got.ok ? got.data.finding : null} findingMood="plain">
      <GotGate got={got}>{(d) => <TrendChart d={d} />}</GotGate>
    </HomeCard>
  );
}

function TrendChart({ d }: { d: TrendData }) {
  const max = Math.max(1, ...d.orders, ...d.po, ...d.grn);
  const n = d.labels.length;
  const W = 600;
  const H = 180;
  const pts = (a: number[]) => a.map((v, i) => `${((i * W) / (n - 1)).toFixed(1)},${(H - 6 - (v / max) * (H - 12)).toFixed(1)}`).join(" ");
  if (max <= 1) return <p className="py-8 text-center text-sm text-muted-foreground">Nothing booked, bought or received in 12 weeks.</p>;
  return (
    <div>
      <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {SERIES.map((s) => (
          <li key={s.key} className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-full" style={{ background: s.colour }} aria-hidden />
            {s.label} <b className="tabular-nums text-heading">{fmtCompactInr(d[s.key][n - 1])}</b>
            <span>this week</span>
          </li>
        ))}
      </ul>
      <div className="relative">
        <span className="absolute right-0 top-0 text-[11px] tabular-nums text-muted-foreground">{fmtCompactInr(max)}</span>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-44 w-full" role="img" aria-label="Orders booked, POs raised and goods received by week">
          {[0.25, 0.5, 0.75].map((f) => (
            <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} stroke="var(--border)" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
          ))}
          <polygon points={`0,${H} ${pts(d.orders)} ${W},${H}`} fill="var(--primary)" opacity="0.08" />
          {SERIES.map((s) => (
            <polyline key={s.key} points={pts(d[s.key])} fill="none" stroke={s.colour} strokeWidth="2.25" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        <div className="mt-1 grid text-[10.5px] tabular-nums text-muted-foreground" style={{ gridTemplateColumns: `repeat(${n}, minmax(0,1fr))` }}>
          {d.labels.map((l, i) => (
            <span key={l} className={i % 2 ? "invisible sm:visible" : ""}>
              {l}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------- Buying vs budget ---------------- */

async function BudgetCard() {
  const got = await homeBudget();
  return (
    <HomeCard
      title="Buying vs budget"
      sub="PO rates against the approved budget · line = budget"
      icon="indian-rupee"
      tone="warning"
      aside={<CardLink href="/purchase/over-budget">Over budget</CardLink>}
      finding={got.ok ? got.data.finding : null}
      findingMood={got.ok && got.data.rows.some((r) => r.mood === "bad") ? "bad" : got.ok && got.data.rows.some((r) => r.mood === "warn") ? "warn" : "good"}
    >
      <GotGate got={got}>{(d) => <Bars rows={d.rows} max={Math.max(120, ...d.rows.map((r) => r.value))} empty="No PO line matches an approved budget yet." />}</GotGate>
    </HomeCard>
  );
}

/* ---------------- Cash ---------------- */

async function CashCard({ caps }: { caps: DashboardCaps }) {
  const got = await homeCash(caps);
  return (
    <HomeCard title="Money in and out" sub="Next 4 weeks · receivables vs vendor bills" icon="wallet" tone="success" finding={got.ok ? got.data.finding : null} findingMood={got.ok && got.data.undatedBills ? "warn" : "plain"}>
      <GotGate got={got}>
        {(d) => {
          const max = Math.max(1, ...d.weeks.flatMap((w) => [w.inflow, w.outflow]));
          return (
            <div>
              <div className="grid h-32 grid-cols-4 items-end gap-3">
                {d.weeks.map((w) => (
                  <div key={w.label} className="flex h-full items-end justify-center gap-1" title={`${w.label}: in ${fmtCompactInr(w.inflow)}, out ${fmtCompactInr(w.outflow)}`}>
                    <span className="w-1/3 rounded-t" style={{ height: `${Math.max(2, (w.inflow / max) * 100)}%`, background: "var(--success)" }} />
                    <span className="w-1/3 rounded-t" style={{ height: `${Math.max(2, (w.outflow / max) * 100)}%`, background: "var(--danger)", opacity: 0.75 }} />
                  </div>
                ))}
              </div>
              <div className="mt-1 grid grid-cols-4 gap-3 text-center text-[11px] text-muted-foreground">
                {d.weeks.map((w) => (
                  <span key={w.label}>{w.label}</span>
                ))}
              </div>
              <p className="mt-2 flex flex-wrap gap-x-4 text-xs text-muted-foreground">
                <span>
                  <span className="mr-1 inline-block size-2 rounded-full bg-success" />
                  In {fmtCompactInr(d.weeks.reduce((n, w) => n + w.inflow, 0))}
                </span>
                <span>
                  <span className="mr-1 inline-block size-2 rounded-full bg-danger" />
                  Out {fmtCompactInr(d.weeks.reduce((n, w) => n + w.outflow, 0))}
                </span>
                {d.overdueIn > 0 && <span className="text-danger">{fmtCompactInr(d.overdueIn)} overdue to us</span>}
              </p>
            </div>
          );
        }}
      </GotGate>
    </HomeCard>
  );
}

/* ---------------- Orders at risk ---------------- */

async function RiskCard({ lens }: { lens: Lens }) {
  const got = await homeRisk(lens);
  return (
    <HomeCard
      title="Orders at risk"
      sub="Late first, then by ship date · the step holding it"
      icon="triangle-alert"
      tone="danger"
      aside={got.ok && got.data.total > got.data.rows.length ? <CardLink href="/orders/progress">All {got.data.total}</CardLink> : <CardLink href="/orders/progress">Progress</CardLink>}
    >
      <GotGate got={got}>
        {(d) =>
          d.rows.length ? (
            <ul>
              {d.rows.map((r) => (
                <ListRow key={r.key} href={r.href} lead={<b className="w-36 shrink-0 truncate text-[12.5px] text-heading" title={r.reNo}>{r.reNo}</b>} main={r.buyer} sub={r.cause} trail={<Pill mood={r.mood}>{r.days}</Pill>} />
              ))}
            </ul>
          ) : (
            <p className="py-6 text-center text-sm text-success">No order is late or at risk.</p>
          )
        }
      </GotGate>
    </HomeCard>
  );
}

/* ---------------- Approvals ---------------- */

async function ApprovalsCard() {
  const got = await homeApprovals();
  return (
    <HomeCard title="Approvals" sub="Raised in the last 30 days" icon="circle-dot" aside={<CardLink href="/approvals">My approvals</CardLink>} finding={got.ok ? got.data.oldest : null}>
      <GotGate got={got}>
        {(d) => (
          <div className="h-48">
            <DonutChart slices={d.slices.map((s) => ({ label: s.label, count: s.count, tone: MOOD_TONE[s.mood] }))} total={d.total} unit="runs" />
          </div>
        )}
      </GotGate>
    </HomeCard>
  );
}

/* ---------------- Pipeline ---------------- */

async function PipelineCard({ lens }: { lens: Lens }) {
  const got = await homePipeline(lens);
  return (
    <HomeCard title={got.ok ? `Where the ${got.data.total} open orders are` : "Where orders are"} sub="Each order at the first step not finished" icon="layers" finding={got.ok ? got.data.finding : null} findingMood="plain">
      <GotGate got={got}>{(d) => <Bars rows={d.rows} empty="No open orders." />}</GotGate>
    </HomeCard>
  );
}

/* ---------------- Ship dates ---------------- */

async function ShipCard({ lens }: { lens: Lens }) {
  const got = await homeShip(lens);
  return (
    <HomeCard title="Shipping in the next 14 days" sub="Orders by ship date · red = not packed" icon="ship" tone="info" finding={got.ok ? got.data.finding : null} findingMood={got.ok && got.data.days.some((x) => x.unpacked) ? "bad" : "good"}>
      <GotGate got={got}>
        {(d) => {
          const max = Math.max(1, ...d.days.map((x) => x.orders));
          return (
            <div>
              <div className="grid h-28 grid-cols-14 items-end gap-1" style={{ gridTemplateColumns: "repeat(14, minmax(0,1fr))" }}>
                {d.days.map((x) => (
                  <span
                    key={x.date}
                    title={`${x.orders} ship, ${x.unpacked} not packed`}
                    className="rounded-t"
                    style={{ height: x.orders ? `${(x.orders / max) * 100}%` : "3px", background: x.unpacked ? "var(--danger)" : x.orders ? "var(--primary)" : "var(--border)" }}
                  />
                ))}
              </div>
              <div className="mt-1 grid text-center text-[10.5px] tabular-nums text-muted-foreground" style={{ gridTemplateColumns: "repeat(14, minmax(0,1fr))" }}>
                {d.days.map((x, i) => (
                  <span key={x.date} className={i % 2 ? "invisible sm:visible" : i === 0 ? "font-semibold text-heading" : ""}>
                    {x.label}
                  </span>
                ))}
              </div>
            </div>
          );
        }}
      </GotGate>
    </HomeCard>
  );
}

/* ---------------- Material readiness ---------------- */

async function ReadyCard({ lens }: { lens: Lens }) {
  const got = await homeReady(lens);
  return (
    <HomeCard
      title="Can we start cutting?"
      sub="Material received against the BOM, per order · lines fully in"
      icon="scissors"
      tone="success"
      aside={<CardLink href="/purchase/requirement-po">Raise PO</CardLink>}
      finding={got.ok ? got.data.finding : null}
      findingMood="plain"
    >
      <GotGate got={got}>{(d) => <Bars rows={d.rows} max={100} empty="No open orders with a ship date." />}</GotGate>
    </HomeCard>
  );
}

/* ---------------- Tasks ---------------- */

async function TasksCard({ lens }: { lens: Lens }) {
  const got = await homeTasks(lens);
  return (
    <HomeCard title="My tasks" sub="Approvals waiting on you and T&A steps due" icon="clipboard-list" aside={<CardLink href="/approvals">All</CardLink>}>
      <GotGate got={got}>
        {(rows) =>
          rows.length ? (
            <div>
              {(["Overdue", "Today", "This week", "Later"] as TaskRow["group"][]).map((g) => {
                const list = rows.filter((r) => r.group === g);
                if (!list.length) return null;
                return (
                  <div key={g}>
                    <p className="pt-1.5 text-[11px] font-semibold text-muted-foreground">{g}</p>
                    <ul>
                      {list.map((r) => (
                        <ListRow key={r.key} href={r.href} main={r.title} sub={r.module} trail={<Pill mood={r.mood}>{r.due}</Pill>} />
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="py-6 text-center text-sm text-success">Nothing waiting on you this week.</p>
          )
        }
      </GotGate>
    </HomeCard>
  );
}

/* ---------------- Suppliers ---------------- */

async function SuppliersCard() {
  const got = await homeSuppliers();
  return (
    <HomeCard title="Top suppliers" sub="PO value · still to come · on-time delivery" icon="truck" aside={<CardLink href="/purchase/overview">Purchase</CardLink>}>
      <GotGate got={got}>
        {(rows) =>
          rows.length ? (
            <table className="w-full text-[12.5px]">
              <thead>
                <tr className="text-left text-[11px] text-muted-foreground">
                  <th className="pb-1.5 font-medium">Supplier</th>
                  <th className="pb-1.5 text-right font-medium">PO value</th>
                  <th className="pb-1.5 text-right font-medium">To come</th>
                  <th className="pb-1.5 text-right font-medium">On time</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="border-t border-border/60">
                    <td className="max-w-0 truncate py-1.5 pr-2 text-heading">{r.vendor}</td>
                    <td className="py-1.5 text-right tabular-nums">{fmtCompactInr(r.value)}</td>
                    <td className="py-1.5 text-right tabular-nums text-muted-foreground">{fmtCompactInr(r.open)}</td>
                    <td className="py-1.5 text-right">
                      {r.onTime == null ? <span className="text-muted-foreground">—</span> : <Pill mood={r.onTime >= 90 ? "good" : r.onTime >= 70 ? "warn" : "bad"}>{r.onTime}%</Pill>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="py-6 text-center text-sm text-muted-foreground">No purchase orders placed yet.</p>
          )
        }
      </GotGate>
    </HomeCard>
  );
}

/* ---------------- Activity ---------------- */

async function ActivityCard({ caps }: { caps: DashboardCaps }) {
  const got = await homeActivity(caps);
  return (
    <HomeCard title="Recent activity" sub="Across the modules you can open" icon="activity" tone="muted">
      <GotGate got={got}>
        {(rows) =>
          rows.length ? (
            <ul>
              {rows.map((r) => (
                <ListRow
                  key={r.key}
                  href={r.href}
                  lead={<span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary-soft text-[9.5px] font-bold text-primary">{r.badge}</span>}
                  main={r.title}
                  sub={r.detail}
                  trail={<span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{fmtAgo(r.at)}</span>}
                />
              ))}
            </ul>
          ) : (
            <p className="py-6 text-center text-sm text-muted-foreground">Nothing recorded recently.</p>
          )
        }
      </GotGate>
    </HomeCard>
  );
}

/* ---------------- Stock ---------------- */

async function StockCard() {
  const got = await homeStock();
  return (
    <HomeCard title="Stock across stores" sub="By how long it has sat" icon="warehouse" aside={<CardLink href="/stores/overview">Stores</CardLink>} finding={got.ok ? got.data.finding : null} findingMood={got.ok && got.data.slices[3].count ? "bad" : "good"}>
      <GotGate got={got}>
        {(d) => (
          <div className="h-48">
            <DonutChart slices={d.slices.map((s) => ({ label: s.label, count: s.count, tone: MOOD_TONE[s.mood] }))} total={d.slices.reduce((n, s) => n + s.count, 0)} unit="lots" />
          </div>
        )}
      </GotGate>
    </HomeCard>
  );
}

/* ---------------- Inbound ---------------- */

async function InboundCard() {
  const got = await homeInbound();
  return (
    <HomeCard title="Arriving this week" sub="Open POs by expected delivery · late first" icon="package" aside={<CardLink href="/purchase/grn">GRN</CardLink>}>
      <GotGate got={got}>
        {(rows) =>
          rows.length ? (
            <ul>
              {rows.slice(0, 7).map((r) => (
                <ListRow
                  key={r.key}
                  href={r.href}
                  lead={<span className="w-20 shrink-0 text-[12px] font-semibold" style={{ color: r.mood === "plain" ? "var(--heading)" : MOOD_VAR[r.mood] }}>{r.when}</span>}
                  main={r.vendor}
                  sub={r.po}
                  trail={<span className="shrink-0 text-[12px] font-semibold tabular-nums text-heading">{fmtCompactInr(r.value)}</span>}
                />
              ))}
            </ul>
          ) : (
            <p className="py-6 text-center text-sm text-muted-foreground">Nothing due in the next 7 days.</p>
          )
        }
      </GotGate>
    </HomeCard>
  );
}

/* ---------------- Needs you + KPI row ---------------- */

export async function NeedsSection({ lens }: { lens: Lens }) {
  return <NeedsStrip items={await homeNeeds(lens)} />;
}

export async function KpiSection({ lens, caps }: { lens: Lens; caps: DashboardCaps }) {
  return <KpiTiles tiles={await homeKpis(lens, caps)} />;
}
