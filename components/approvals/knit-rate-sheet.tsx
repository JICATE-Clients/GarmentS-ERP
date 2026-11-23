import { SheetSection } from "@/components/approvals/sheet-parts";
import { fmtFixed, fmtNumber } from "@/lib/format";
import type { KnitRateCard, KnitRateRe } from "@/lib/approvals/knitting-rate-cards";

/**
 * THE MD'S KNITTING OVER-BUDGET SHEET (spec "Rate Confirmation & Over-Budget Approval System" §3,
 * user 2026-11-17). Two blocks and nothing else — the spec asks for it "without requiring external
 * charts or components":
 *
 *   §3.1 per fabric: description · category, RE, Program Qty (kg), Budget Net Rate, Requested Net
 *        Rate, Δ rate / kg, Δ cost. No budget reads "No Budget" — never 0 — and its whole amount is
 *        the variance (§3.3).
 *   §3.2 per RE: "Approving this order reduces <RE> profit by ₹X (Margin: a % → b % vs 15.0 %
 *        Target Line)".
 *
 * Rates are NET (basic + GST) on both sides (D5). Figures come from `loadKnitRateCards`.
 */
const money = (n: number) => `₹${fmtFixed(n, 2)}`;
const signed = (n: number) => `${n >= 0 ? "+" : "−"}₹${fmtFixed(Math.abs(n), 2)}`;

export function KnitRateSheet({ card }: { card: KnitRateCard }) {
  const totalKg = card.lines.reduce((t, l) => t + l.kg, 0);
  const res = [...new Set(card.lines.map((l) => l.reNo).filter(Boolean))];
  return (
    <div className="space-y-4">
      {/* THE ORDER AT A GLANCE (client 2026-11-21, modelled on the Budget screen's header): which KO,
          for which RE(s), to which knitter, how much — and what Approve does. Knitting only: a
          process order's approve does not issue it. */}
      {card.kind === "knitting" ? (
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
            <span>
              <span className="text-xs text-muted-foreground">KO </span>
              <span className="font-mono font-semibold">{card.code ?? "—"}</span>
            </span>
            <span>
              <span className="text-xs text-muted-foreground">RE </span>
              <span className="font-mono">{res.join(", ") || "General Work"}</span>
            </span>
            <span>
              <span className="text-xs text-muted-foreground">Knitter </span>
              <span className="font-medium">{card.vendor ?? "—"}</span>
            </span>
            <span className="tabular-nums">
              <span className="text-xs text-muted-foreground">Program </span>
              <span className="font-semibold">{fmtNumber(totalKg)} kg</span>
              <span className="text-xs text-muted-foreground">{` · ${card.lines.length} fabric${card.lines.length === 1 ? "" : "s"} · GST ${fmtNumber(card.gstPct)}%`}</span>
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Approving authorises these rates <b className="text-foreground">and issues the knitting order</b> in the same step. Revise sends it back to change the rate.
          </p>
        </div>
      ) : null}

      {/* THE OPERATOR'S REASON (0932, client 2026-11-21) — why the rate is more than budget, read before deciding. */}
      {card.reason ? (
        <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          <span className="font-semibold text-warning">More than budget — reason: </span>
          {card.reason}
        </p>
      ) : null}

      <SheetSection title={`Rate vs budget, per ${card.kind === "process" ? "line" : "fabric"} (GST included)`}>
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-[var(--table-head-bg)] text-[var(--table-head-fg)]">
                <th className="px-2.5 py-1.5 text-left text-xs font-semibold">{card.kind === "process" ? "Line" : "Fabric"}</th>
                <th className="px-2.5 py-1.5 text-left text-xs font-semibold">RE</th>
                <th className="px-2.5 py-1.5 text-right text-xs font-semibold">{card.kind === "process" ? "Qty" : "Program Qty"}</th>
                <th className="px-2.5 py-1.5 text-right text-xs font-semibold">Budget Net Rate</th>
                <th className="px-2.5 py-1.5 text-right text-xs font-semibold">Requested Net Rate</th>
                <th className="px-2.5 py-1.5 text-right text-xs font-semibold">Δ Rate / kg</th>
                <th className="px-2.5 py-1.5 text-right text-xs font-semibold">Δ Cost</th>
              </tr>
            </thead>
            <tbody>
              {card.lines.map((l, i) => (
                <tr key={i} className="border-t border-border align-top">
                  <td className="px-2.5 py-1.5">
                    <span className="block font-medium">{l.fabric}</span>
                    <span className="block text-xs text-muted-foreground">
                      {[l.category, l.gsm ? `${fmtNumber(l.gsm)} GSM` : null].filter(Boolean).join(" · ") || "—"}
                    </span>
                  </td>
                  <td className="px-2.5 py-1.5 font-mono text-xs">{l.reNo ?? "—"}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtNumber(l.kg)} kg</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">
                    {l.budget == null ? <span className="font-semibold text-danger">No Budget</span> : `${money(l.budget)}/kg`}
                  </td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">
                    <span className="block font-semibold">{money(l.net)}/kg</span>
                    <span className="block text-xs text-muted-foreground">
                      basic {money(l.basic)} + {fmtNumber(card.gstPct)}%
                    </span>
                  </td>
                  <td className={`px-2.5 py-1.5 text-right tabular-nums ${l.diff != null && l.diff > 0 ? "text-danger" : ""}`}>
                    {l.diff == null ? "—" : signed(l.diff)}
                  </td>
                  <td className={`px-2.5 py-1.5 text-right font-semibold tabular-nums ${l.variance > 0 ? "text-danger" : ""}`}>
                    {signed(l.variance)}
                    {l.budget == null ? <span className="block text-xs font-normal text-muted-foreground">unbudgeted</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-border font-semibold">
                <td className="px-2.5 py-1.5" colSpan={6}>
                  Total cost variance
                </td>
                <td className={`px-2.5 py-1.5 text-right tabular-nums ${card.totalVariance > 0 ? "text-danger" : ""}`}>{signed(card.totalVariance)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </SheetSection>

      <SheetSection title={`Margin impact per RE (target ${fmtFixed(card.targetPct, 1)}%)`}>
        <div className="space-y-2">
          {card.res.map((r, i) => (
            <ReImpact key={r.reId ?? i} re={r} target={card.targetPct} />
          ))}
        </div>
      </SheetSection>
    </div>
  );
}

function ReImpact({ re, target }: { re: KnitRateRe; target: number }) {
  const name = re.reNo ?? "this RE";
  const below = re.newMarginPct != null && re.newMarginPct < target;
  return (
    <div className={`rounded-lg border px-3 py-2 text-sm ${below ? "border-danger/40 bg-danger/5" : "border-warning/40 bg-warning/5"}`}>
      <p className="font-semibold">
        Approving this order {re.variance >= 0 ? "reduces" : "raises"} <span className="font-mono">{name}</span> profit by ₹
        {fmtFixed(Math.abs(re.variance), 2)}
      </p>
      {re.marginPct != null && re.newMarginPct != null ? (
        <p className="mt-0.5 tabular-nums">
          Margin <b>{fmtFixed(re.marginPct, 1)}%</b> → <b className={below ? "text-danger" : ""}>{fmtFixed(re.newMarginPct, 1)}%</b>
          <span className="text-muted-foreground">
            {" "}
            ({re.newMarginPct - re.marginPct >= 0 ? "+" : "−"}
            {fmtFixed(Math.abs(re.newMarginPct - re.marginPct), 1)} pts) vs {fmtFixed(target, 1)}% target
          </span>
          {re.profit != null && re.newProfit != null && re.sales != null ? (
            <span className="block text-xs text-muted-foreground">
              Profit ₹{fmtFixed(re.profit, 2)} → ₹{fmtFixed(re.newProfit, 2)} on sales ₹{fmtFixed(re.sales, 2)}
            </span>
          ) : null}
          {below ? <span className="block text-xs font-semibold text-danger">Below the {fmtFixed(target, 1)}% target after this order</span> : null}
        </p>
      ) : null}
      {re.note ? <p className="mt-0.5 text-xs text-muted-foreground">{re.note}</p> : null}
    </div>
  );
}
