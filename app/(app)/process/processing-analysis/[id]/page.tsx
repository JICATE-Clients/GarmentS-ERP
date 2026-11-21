import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { getProcessingSheet, listRouteHops } from "@/lib/process/processing-service";
import type { RouteHop } from "@/lib/process/processing-types";
import { letterheadLogoOf } from "@/lib/orders/fabric-bom/letterhead";
import { PoPrintToolbar } from "@/components/purchase/po-print-toolbar";
import { DocumentPrintStyles } from "@/components/orders/document-print-styles";
import { ReportTable, SectionCard, SheetMasthead, Td, Th, stripeRow, totalRowStyle } from "@/components/orders/report-kit";
import { fmtDate, fmtDateTime, fmtNumber } from "@/lib/format";
import { compoundedLoss } from "@/lib/process/processing-types";

/**
 * PROCESSING ANALYSIS — ONE DELIVERY (user 2026-11-17, "continue to build next step"): the processing twin
 * of the Knitting Analysis, read live off the delivery's posted documents.
 *
 *   header line   Delivery · Process (or the chain) · Processor · Allowed loss
 *   chain         a Multiple Process delivery's steps, each with its loss %, and the compounded allowed
 *   lines         per line: RE, colour · shade, target, program, sent, used, received, written off, at processor
 *   DCs           every DC line that went out: DC, date, from store · lot, kg
 *   receipts      every receipt line: GRN, dates, used, received, loss (%), into store · lot
 *   the box       LOSS : (used − received) + written off, % of what the processor consumed — red past the allowed
 *
 * A chain is received once, after its last step, so its loss is one figure against the compounded allowed;
 * the per-step % is what was AGREED, not something measured step by step.
 */
export default async function ProcessingAnalysisSheetPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("stores", "view");
  const { id } = await params;
  const [sheet, hops] = await Promise.all([getProcessingSheet(id), listRouteHops(id)]);
  if (!sheet) notFound();
  const route = routeByLot(hops, sheet.id);

  const s = await createClient();
  const { data: co } = await s.from("company_profile").select("*").limit(1).maybeSingle();
  const c = (co ?? null) as Record<string, unknown> | null;
  const cs = (k: string) => (typeof c?.[k] === "string" && (c[k] as string).trim() ? (c[k] as string) : null);
  const companyName = cs("company_name") ?? cs("company_short_name") ?? "RAAGAM EXPORTS";
  const muted = "text-[10.5px] text-[#4b5563]";
  const t = sheet.totals;
  const dcPrints = [...new Map(sheet.dcs.map((d) => [d.id, d])).values()];
  const processText = sheet.chain.length ? sheet.chain.map((x) => x.name).join(" → ") : (sheet.process_name ?? "—");

  return (
    <div>
      <PoPrintToolbar backHref="/process/processing-analysis" backLabel="Processing Analysis" />
      {/* THE DELIVERY'S PRINTS, ONE STRIP — each DC's Job Work challan one click away. Never printed. */}
      <nav className="mb-3 flex flex-wrap items-center gap-2 text-sm print:hidden" aria-label="Reports for this delivery">
        <span className="text-muted-foreground">Reports:</span>
        <span className="rounded-control bg-primary px-3 py-1.5 font-medium text-primary-foreground">Processing Analysis</span>
        {dcPrints.map((d) => (
          <Link key={d.id} href={`/stores/process-dc/${d.id}/print`} className="rounded-control border border-border px-3 py-1.5 font-medium text-primary hover:bg-muted">
            Job Work DC · {d.code ?? "—"}
            {d.dc_date ? <span className="ml-1 text-xs text-muted-foreground">{fmtDate(d.dc_date)}</span> : null}
          </Link>
        ))}
        <Link href={`/process/processing-delivery/${sheet.id}`} className="rounded-control border border-border px-3 py-1.5 font-medium text-primary hover:bg-muted">
          Open the delivery
        </Link>
      </nav>
      <DocumentPrintStyles scope="po" />
      <article className="po-sheet mx-auto max-w-[1100px] space-y-3 bg-white pb-6 text-[12px] text-[#17202b]">
        <div className="po-keep space-y-2">
          <SheetMasthead
            company={{ name: companyName, unit: sheet.unit, logo: letterheadLogoOf(c) }}
            kind="Processing Analysis"
            reNo={sheet.code}
            meta={<span className="tabular-nums">Printed {fmtDateTime(new Date().toISOString())}</span>}
            dense
          />
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 rounded border border-[#17202b] px-3 py-1.5 font-semibold sm:grid-cols-4">
            <div>
              <span className="text-[#4b5563]">Delivery : </span>
              <span className="font-mono">{sheet.code ?? "—"}</span>
              {sheet.order_date ? <span className={muted}> · {fmtDate(sheet.order_date)}</span> : null}
            </div>
            <div>
              <span className="text-[#4b5563]">{sheet.chain.length ? "Process Chain : " : "Process : "}</span>
              {processText}
            </div>
            <div>
              <span className="text-[#4b5563]">Processor : </span>
              {sheet.vendor_name ?? "—"}
            </div>
            <div>
              <span className="text-[#4b5563]">Allowed Loss : </span>
              {sheet.allowed_pct == null ? "—" : `${fmtNumber(sheet.allowed_pct)}%`}
            </div>
          </div>
        </div>

        {sheet.chain.length ? (
          <SectionCard dense title="Process chain" total={`${fmtNumber(compoundedLoss(sheet.chain.map((x) => x.loss_pct)))}%`} totalLabel="Allowed, compounded" note="One DC, the fabric at the processor through every step, received once after the last step.">
            <ReportTable bare>
              <thead>
                <tr>
                  <Th right>Step</Th>
                  <Th>Process</Th>
                  <Th right>Allowed loss</Th>
                </tr>
              </thead>
              <tbody>
                {sheet.chain.map((x, i) => (
                  <tr key={i} style={stripeRow(i)}>
                    <Td right>{i + 1}</Td>
                    <Td>{x.name}</Td>
                    <Td right>{fmtNumber(x.loss_pct)}%</Td>
                  </tr>
                ))}
              </tbody>
            </ReportTable>
          </SectionCard>
        ) : null}

        {route.length ? (
          <SectionCard
            dense
            title="Route across processors"
            total={route.length === 1 ? route[0].hops.map((h) => h.process_name).join(" → ") : `${route.length} lots`}
            totalLabel={route.length === 1 ? `Lot ${route[0].lot}` : "Lots"}
            note="Each processor is its own delivery and GRN; the lot carried through our store links them. This delivery's hop is in bold."
          >
            <ReportTable bare>
              <thead>
                <tr>
                  <Th>Lot</Th>
                  <Th right>Hop</Th>
                  <Th>Delivery</Th>
                  <Th>Processor</Th>
                  <Th>Process</Th>
                  <Th right>Sent</Th>
                  <Th right>Received</Th>
                  <Th right>Loss</Th>
                  <Th right>Cumulative loss</Th>
                </tr>
              </thead>
              <tbody>
                {route.flatMap((r) =>
                  r.hops.map((h, i) => (
                    <tr key={`${r.lot}-${h.hop}-${h.order_id}`} style={stripeRow(i)} className={`po-keep ${h.order_id === sheet.id ? "font-semibold" : ""}`}>
                      <Td mono>{i === 0 ? r.lot : ""}</Td>
                      <Td right>{h.hop}</Td>
                      <Td mono>{h.order_code ?? ""}</Td>
                      <Td>{h.vendor_name ?? ""}</Td>
                      <Td>{h.process_name}</Td>
                      <Td right>{fmtNumber(h.sent_kg)}</Td>
                      <Td right>{h.received_kg ? fmtNumber(h.received_kg) : ""}</Td>
                      <Td right>
                        {h.received_kg ? fmtNumber(h.loss_kg) : ""}
                        {h.received_kg && h.sent_kg > 0 ? <span className={muted}> ({fmtNumber(pct(h.loss_kg, h.sent_kg))}%)</span> : null}
                      </Td>
                      <Td right>{h.cumulative_pct == null ? "" : `${fmtNumber(h.cumulative_pct)}%`}</Td>
                    </tr>
                  )),
                )}
              </tbody>
            </ReportTable>
          </SectionCard>
        ) : null}

        <SectionCard dense title="Lines" total={`${fmtNumber(t.received)} / ${fmtNumber(t.sent)}`} totalLabel="Received / Sent kg">
          <ReportTable bare>
            <thead>
              <tr>
                <Th>Fabric</Th>
                <Th>RE</Th>
                <Th>Colour · Shade</Th>
                <Th>Target</Th>
                <Th right>Program</Th>
                <Th right>Sent</Th>
                <Th right>Used</Th>
                <Th right>Received</Th>
                <Th right>Written off</Th>
                <Th right>At processor</Th>
              </tr>
            </thead>
            <tbody>
              {sheet.lines.map((l, i) => (
                <tr key={l.id} style={stripeRow(i)} className="po-keep align-top">
                  <Td>
                    <span className="font-semibold">{l.description}</span>
                  </Td>
                  <Td mono>{l.re_no ?? ""}</Td>
                  <Td>
                    {l.colour ?? ""}
                    {l.shade ? <div className={muted}>{l.shade}</div> : null}
                  </Td>
                  <Td>{l.target ?? ""}</Td>
                  <Td right>{l.program_kg == null ? "" : fmtNumber(l.program_kg)}</Td>
                  <Td right>{fmtNumber(l.sent_kg)}</Td>
                  <Td right>{fmtNumber(l.used_kg)}</Td>
                  <Td right>{fmtNumber(l.received_kg)}</Td>
                  <Td right>{l.written_off_kg ? fmtNumber(l.written_off_kg) : ""}</Td>
                  <Td right>{l.at_vendor_kg ? fmtNumber(l.at_vendor_kg) : ""}</Td>
                </tr>
              ))}
              <tr style={totalRowStyle()} className="font-semibold">
                <Td colSpan={5} right>
                  Total kg
                </Td>
                <Td right>{fmtNumber(t.sent)}</Td>
                <Td right>{fmtNumber(t.used)}</Td>
                <Td right>{fmtNumber(t.received)}</Td>
                <Td right>{t.written_off ? fmtNumber(t.written_off) : ""}</Td>
                <Td right>{t.at_vendor ? fmtNumber(t.at_vendor) : ""}</Td>
              </tr>
            </tbody>
          </ReportTable>
        </SectionCard>

        <SectionCard dense title="Delivery challans" total={fmtNumber(t.sent)} totalLabel="Sent kg">
          <ReportTable bare>
            <thead>
              <tr>
                <Th>DC No / Date</Th>
                <Th>Line</Th>
                <Th>From · Lot</Th>
                <Th right>Kg</Th>
              </tr>
            </thead>
            <tbody>
              {sheet.dcs.length ? (
                sheet.dcs.map((d, i) => (
                  <tr key={`${d.id}-${i}`} style={stripeRow(i)} className="po-keep">
                    <Td mono>
                      {d.code ?? ""}
                      <div className={muted}>{d.dc_date ? fmtDate(d.dc_date) : ""}</div>
                    </Td>
                    <Td>{d.line}</Td>
                    <Td>{[d.store, d.lot].filter(Boolean).join(" · ")}</Td>
                    <Td right>{fmtNumber(d.kg)}</Td>
                  </tr>
                ))
              ) : (
                <tr>
                  <Td colSpan={4}>Nothing has gone out yet.</Td>
                </tr>
              )}
            </tbody>
          </ReportTable>
        </SectionCard>

        <SectionCard dense title="Fabric receipts (GRN)" total={fmtNumber(t.received)} totalLabel="Received kg">
          <ReportTable bare>
            <thead>
              <tr>
                <Th>GRN No / Date</Th>
                <Th>Processor DC</Th>
                <Th>Line</Th>
                <Th>Into · Lot</Th>
                <Th right>Used</Th>
                <Th right>Received</Th>
                <Th right>Loss</Th>
              </tr>
            </thead>
            <tbody>
              {sheet.receipts.length ? (
                sheet.receipts.map((r, i) => (
                  <tr key={`${r.id}-${i}`} style={stripeRow(i)} className="po-keep">
                    <Td mono>
                      {r.code ?? ""}
                      <div className={muted}>{r.receipt_date ? fmtDate(r.receipt_date) : ""}</div>
                    </Td>
                    <Td mono>{r.vendor_dc_no ?? ""}</Td>
                    <Td>{r.line}</Td>
                    <Td>{[r.store, r.lot].filter(Boolean).join(" · ")}</Td>
                    <Td right>{fmtNumber(r.used_kg)}</Td>
                    <Td right>{fmtNumber(r.received_kg)}</Td>
                    <Td right>
                      {fmtNumber(r.loss_kg)}
                      {r.loss_pct != null ? <span className={muted}> ({fmtNumber(r.loss_pct)}%)</span> : null}
                    </Td>
                  </tr>
                ))
              ) : (
                <tr>
                  <Td colSpan={7}>Nothing received yet.</Td>
                </tr>
              )}
            </tbody>
          </ReportTable>
        </SectionCard>

        {/* THE BOX — the loss against the allowed; red past it (it flags, never blocks). */}
        <div className={`po-keep rounded border-2 px-4 py-2 text-[13px] font-bold ${t.over ? "border-[#b42318] text-[#b42318]" : "border-[#17202b]"}`}>
          PROCESS LOSS : {fmtNumber(t.loss)} KGS
          {t.loss_pct != null ? ` ( ${fmtNumber(t.loss_pct)} % )` : ""}
          {sheet.allowed_pct != null ? <span className="font-semibold"> · allowed {fmtNumber(sheet.allowed_pct)} %</span> : null}
          {t.at_vendor > 0.0005 ? <span className="font-semibold"> · still at the processor {fmtNumber(t.at_vendor)} KGS</span> : null}
        </div>
      </article>
    </div>
  );
}

const pct = (loss: number, base: number) => (base > 0 ? Math.round((loss / base) * 100 * 100) / 100 : 0);

/**
 * THE END-TO-END ROUTE (D3, user 2026-11-20): every processing hop of every lot this delivery touched,
 * in hop order — Dyeing at one processor, Stenter at the next, Compact at a third — each its own
 * delivery and GRN, linked only by the lot carried through our store (no new column). Cumulative loss
 * is measured from the FIRST hop's sent kg to each hop's received kg, so the last row is the whole
 * route's loss. A hop still out (nothing received) shows no loss and no cumulative figure.
 */
function routeByLot(hops: readonly RouteHop[], orderId: string): { lot: string; hops: (RouteHop & { cumulative_pct: number | null })[] }[] {
  const byLot = new Map<string, RouteHop[]>();
  for (const h of hops) byLot.set(h.lot_no, [...(byLot.get(h.lot_no) ?? []), h]);
  return [...byLot.entries()]
    .map(([lot, hs]) => {
      const ordered = [...hs].sort((a, b) => a.hop - b.hop);
      const first = ordered[0]?.sent_kg ?? 0;
      return {
        lot,
        hops: ordered.map((h) => ({ ...h, cumulative_pct: h.received_kg > 0 && first > 0 ? pct(first - h.received_kg, first) : null })),
      };
    })
    // A route of one hop that is this delivery says nothing the Lines table does not.
    .filter((r) => r.hops.length > 1 || r.hops.some((h) => h.order_id !== orderId))
    .sort((a, b) => a.lot.localeCompare(b.lot));
}
