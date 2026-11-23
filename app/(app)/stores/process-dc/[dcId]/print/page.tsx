import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { getProcessDc } from "@/lib/stores/process-dc-service";
import { letterheadLogoOf, registeredAddressOf } from "@/lib/orders/fabric-bom/letterhead";
import { PoPrintToolbar } from "@/components/purchase/po-print-toolbar";
import { DocumentPrintStyles } from "@/components/orders/document-print-styles";
import { OrderFacts, ReportTable, SectionCard, SheetMasthead, SignOff, Td, Th, stripeRow, totalRowStyle } from "@/components/orders/report-kit";
import { CompanyLine, presentFacts } from "@/components/documents/document-kit";
import { fmtDate, fmtNumber } from "@/lib/format";
import { withCreators } from "@/lib/created-by";
import { KnitJobWorkChallan, type KnitChallanFabric, type KnitChallanLine } from "./knit-job-work-challan";
import { SHADE_LABEL, type ShadeGroup } from "@/lib/process/rate-confirmation-types";

type Sb = Awaited<ReturnType<typeof createClient>>;
type Dc = NonNullable<Awaited<ReturnType<typeof getProcessDc>>>;

/**
 * What the knitter's challan needs beyond `getProcessDc`: each line's yarn row (program kg and
 * its fabric), the fabric rows' spec, what EARLIER dispatched DCs already sent on the same order
 * line, the bin codes, and the DC's own delivery place. Order lines are reached through
 * `dc_line_items.process_order_line_id`, never `delivery_challans.process_order_id` — one DC may
 * carry several knitting orders (0832) and that column names only the first.
 */
async function loadKnitChallanExtras(s: Sb, dc: Dc): Promise<{ fabrics: KnitChallanFabric[]; lines: KnitChallanLine[]; party: string | null }> {
  const polIds = [...new Set(dc.lines.map((l) => l.process_order_line_id).filter((x): x is string => !!x))];
  const [yarnRes, polRes, sentRes, hdrRes] = await Promise.all([
    polIds.length
      ? s.from("process_order_knit_yarns").select("process_order_line_id, knit_fabric_id, required_kg").in("process_order_line_id", polIds)
      : Promise.resolve({ data: [], error: null }),
    polIds.length ? s.from("process_order_lines").select("id, sent_qty").in("id", polIds) : Promise.resolve({ data: [], error: null }),
    polIds.length
      ? s
          .from("dc_line_items")
          .select("process_order_line_id, sent_qty, delivery_challan_id, dc:delivery_challans!delivery_challan_id!inner(status, created_at)")
          .in("process_order_line_id", polIds)
          .neq("delivery_challan_id", dc.id)
          .not("dc.status", "in", "(draft,cancelled)")
          .lt("dc.created_at", dc.created_at)
      : Promise.resolve({ data: [], error: null }),
    s.from("delivery_challans").select("party_name, party_address").eq("id", dc.id).maybeSingle(),
  ]);
  for (const [what, r] of [
    ["Knitting yarn rows", yarnRes],
    ["Order lines", polRes],
    ["Sent on earlier DCs", sentRes],
    ["DC header", hdrRes],
  ] as const) {
    if (r.error) throw new Error(`Job work DC print — ${what}: ${r.error.message}`);
  }
  const yarnOf = new Map(
    ((yarnRes.data ?? []) as { process_order_line_id: string; knit_fabric_id: string; required_kg: number | null }[]).map((y) => [y.process_order_line_id, y]),
  );
  const orderedOf = new Map(((polRes.data ?? []) as { id: string; sent_qty: number | null }[]).map((p) => [p.id, Number(p.sent_qty) || 0]));
  const prevOf = new Map<string, number>();
  for (const r of (sentRes.data ?? []) as unknown as { process_order_line_id: string; sent_qty: number }[]) {
    prevOf.set(r.process_order_line_id, (prevOf.get(r.process_order_line_id) ?? 0) + (Number(r.sent_qty) || 0));
  }

  // Knitting GSM (0835, `knit_gsm`) is read on its own so the print still works on a database
  // that does not have the column yet — it then falls back to the finished GSM.
  const fabIds = [...new Set([...yarnOf.values()].map((y) => y.knit_fabric_id))];
  const knitGsm = new Map<string, number | null>();
  if (fabIds.length) {
    const { data, error } = await s.from("process_order_knit_fabrics").select("id, knit_gsm").in("id", fabIds);
    if (!error) {
      for (const f of (data ?? []) as unknown as { id: string; knit_gsm: number | null }[]) knitGsm.set(f.id, f.knit_gsm == null ? null : Number(f.knit_gsm));
    }
  }

  const fabrics = new Map<string, KnitChallanFabric>();
  const lines: KnitChallanLine[] = dc.lines.map((l) => {
    const y = l.process_order_line_id ? yarnOf.get(l.process_order_line_id) : undefined;
    const k = l.knit;
    if (k) {
      const key = y?.knit_fabric_id ?? `${k.order_id}:${k.fabric}`;
      if (!fabrics.has(key)) {
        fabrics.set(key, {
          key,
          ko: k.order_code,
          fabric: k.fabric,
          finished_dia: k.finished_dia,
          knit_dia: k.knit_dia,
          width_form: k.width_form,
          finished_gsm: k.gsm,
          knit_gsm: (y ? knitGsm.get(y.knit_fabric_id) : null) ?? k.gsm,
          gauge: k.gauge,
          loop_length: k.loop_length,
          ply: k.ply,
        });
      }
    }
    // Yarn already at the knitter (a 0833 transfer DC, or a line sent from no store): no bin.
    const vendorHeld = !!dc.knit_transfer_from || (!l.from_store_id && !l.bin_id);
    return {
      id: l.id,
      item_name: l.item_name,
      uom: l.uom,
      ko: k?.order_code ?? null,
      re: k?.re_no ?? dc.order_no ?? null,
      program_qty: y?.required_kg != null ? Number(y.required_kg) : l.process_order_line_id ? (orderedOf.get(l.process_order_line_id) ?? null) : null,
      prev_sent: l.process_order_line_id ? (prevOf.get(l.process_order_line_id) ?? 0) : 0,
      send_qty: l.sent_qty,
      vendor_held: vendorHeld,
      bags: l.bags,
    };
  });
  // ONE LINE PER YARN (Session 2): "Delivery Now" splits a Send Qty across bins, one DC line per
  // bin. With no bin on the paper those are the same yarn twice, and Program Qty would count twice
  // in the Total — so lines of one order line fold into one, their Send Qty and bags summed.
  const folded: KnitChallanLine[] = [];
  const at = new Map<string, KnitChallanLine>();
  dc.lines.forEach((l, i) => {
    const line = lines[i];
    const k = l.process_order_line_id ? `${l.process_order_line_id}|${line.vendor_held}` : null;
    const was = k ? at.get(k) : undefined;
    if (!was) {
      folded.push(line);
      if (k) at.set(k, line);
      return;
    }
    was.send_qty = Math.round((was.send_qty + line.send_qty) * 1000) / 1000;
    was.bags = was.bags == null && line.bags == null ? null : (was.bags ?? 0) + (line.bags ?? 0);
  });
  const h = (hdrRes.data ?? null) as { party_name: string | null; party_address: string | null } | null;
  const party = [h?.party_name, h?.party_address].filter((x) => !!x && x.trim()).join(", ") || null;
  return { fabrics: [...fabrics.values()], lines: folded, party };
}

/**
 * A PROCESSING DELIVERY'S DC (0864 / 0865, user 2026-11-17): what the dyer or finisher works to — the
 * process, or the CHAIN in order with each step's loss; per line its RE, Target Colour · Shade Group,
 * Target GSM and Dia / Width. Read off the order lines the DC lines point at. Null for a DC whose order
 * names no process (a general process order) — that DC prints exactly as before.
 */
type ProcessingLineSpec = { re: string | null; colour: string | null; shade: string | null; gsm: number | null; dia: string | null };
async function loadProcessingExtras(
  s: Sb,
  dc: Dc,
): Promise<{ process: string | null; chain: { name: string; loss: number }[]; byLine: Map<string, ProcessingLineSpec> } | null> {
  if (!dc.process_order_id) return null;
  const { data: po, error } = await s
    .from("process_orders")
    .select("process:processes!process_id(name), chain:process_order_chain_steps(sno, loss_pct, process:processes!process_id(name))")
    .eq("id", dc.process_order_id)
    .not("process_id", "is", null)
    .maybeSingle();
  if (error) throw new Error(`Job work DC print — processing order: ${error.message}`);
  if (!po) return null;
  type N = { name: string } | { name: string }[] | null;
  const nameOf = (x: N) => (Array.isArray(x) ? (x[0]?.name ?? null) : (x?.name ?? null));
  const row = po as unknown as { process: N; chain: { sno: number; loss_pct: number | string; process: N }[] | null };
  const polIds = [...new Set(dc.lines.map((l) => l.process_order_line_id).filter((x): x is string => !!x))];
  const { data: pol, error: lErr } = polIds.length
    ? await s.from("process_order_lines").select("id, color_name, shade_group, target_gsm, target_dia, so:sales_orders!sales_order_id(order_number)").in("id", polIds)
    : { data: [], error: null };
  if (lErr) throw new Error(`Job work DC print — order lines: ${lErr.message}`);
  type L = { id: string; color_name: string | null; shade_group: ShadeGroup | null; target_gsm: number | string | null; target_dia: string | null; so: { order_number: string | null } | { order_number: string | null }[] | null };
  const byLine = new Map<string, ProcessingLineSpec>(
    ((pol ?? []) as unknown as L[]).map((l) => [
      l.id,
      {
        re: (Array.isArray(l.so) ? l.so[0]?.order_number : l.so?.order_number) ?? null,
        colour: l.color_name,
        shade: l.shade_group ? SHADE_LABEL[l.shade_group] : null,
        gsm: l.target_gsm == null ? null : Number(l.target_gsm),
        dia: l.target_dia,
      },
    ]),
  );
  return {
    process: nameOf(row.process),
    chain: (row.chain ?? []).sort((a, b) => a.sno - b.sno).map((c) => ({ name: nameOf(c.process) ?? "STEP", loss: Number(c.loss_pct) || 0 })),
    byLine,
  };
}

/**
 * THE PROCESS DC, AS PRINTED (doc/stores/dc-plan.md §3): the job-work challan the goods
 * travel on to the processor — vendor with address and GSTIN, the Process Order and RE it
 * is against, expected return, transport, the lines with HSN and lot, and the job-work
 * declaration.
 *
 * THE OUTSIDE-PARTY DOCUMENT SHAPE (user 2026-10-31, the compact vendor PO print):
 * masthead → company line → facts (blank ones left off) → items with a Total row →
 * one-row sign-off. A DC carries no money, so there is no Amount card.
 */
export default async function ProcessDcPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ dcId: string }>;
  /** `?print=1` — opened by Delivery Now: print at once, then back to the queue. */
  searchParams: Promise<{ print?: string }>;
}) {
  await requirePermission("stores", "view");
  const { dcId } = await params;
  const autoPrint = (await searchParams).print === "1";
  const dc = await getProcessDc(dcId);
  if (!dc) notFound();

  const s = await createClient();
  // Prepared By's name (created-by.ts `creator_names`), alongside the letterhead reads.
  const [{ data: co }, { data: unit }, { data: vendor }, { data: addr }, preparedBy] = await Promise.all([
    s.from("company_profile").select("*").limit(1).maybeSingle(),
    s.from("locations").select("name, gst_number").eq("id", dc.location_id).maybeSingle(),
    dc.vendor_id ? s.from("master_vendors").select("name, gst_no").eq("id", dc.vendor_id).maybeSingle() : Promise.resolve({ data: null }),
    dc.vendor_id
      ? s
          .from("master_vendor_addresses")
          .select("street, pin, config_lookups!city_id(name), states!state_id(name)")
          .eq("vendor_id", dc.vendor_id)
          .order("sno")
          .limit(1)
      : Promise.resolve({ data: [] }),
    withCreators([dc]).then((r) => (r[0] as { created_by_name?: string | null }).created_by_name ?? null),
  ]);
  const c = (co ?? null) as Record<string, unknown> | null;
  const cs = (k: string) => (typeof c?.[k] === "string" && (c[k] as string).trim() ? (c[k] as string) : null);
  const u = (unit ?? null) as { name: string | null; gst_number: string | null } | null;
  const v = (vendor ?? null) as { name: string | null; gst_no: string | null } | null;
  const a = ((addr ?? []) as unknown as {
    street: string | null;
    pin: string | null;
    config_lookups: { name: string | null } | null;
    states: { name: string | null } | null;
  }[])[0];
  const vendorAddress = a
    ? [a.street, a.config_lookups?.name, a.states?.name, a.pin].filter((x) => !!x && String(x).trim()).join(", ")
    : null;
  const total = dc.lines.reduce((t, l) => t + l.sent_qty, 0);
  /* A KNITTER'S CHALLAN carries the program (spec "Program Technical Specs", user 2026-11-11):
     the knitter reads gauge, loop length and dia off the paper that came with the yarn. */
  const knitting = dc.lines.some((l) => l.knit);
  // ONE DC, SEVERAL KNITTING ORDERS (0832): each line names its KO and RE; the header lists them all.
  const koList = [...new Map(dc.lines.filter((l) => l.knit).map((l) => [l.knit!.order_id, l.knit!])).values()];
  const manyOrders = koList.length > 1;
  const bagsTotal = dc.lines.reduce((t, l) => t + (l.bags ?? 0), 0);
  const specOf = (l: (typeof dc.lines)[number]) => {
    const k = l.knit;
    if (!k) return null;
    return [
      k.knit_dia || k.finished_dia ? [k.knit_dia ? `KNIT DIA ${k.knit_dia}` : null, k.finished_dia ? `FIN DIA ${k.finished_dia}` : null].filter(Boolean).join(" / ") : null,
      k.width_form === "open_width" ? "OPEN WIDTH" : k.width_form === "tubular" ? "TUBULAR" : null,
      k.gauge ? `${k.gauge}${/gg|gauge/i.test(k.gauge) ? "" : " GG"}` : null,
      k.loop_length != null ? `LL ${fmtNumber(k.loop_length)}${k.loop_length_ref != null ? ` (REF ${fmtNumber(k.loop_length_ref)})` : ""}` : null,
      k.gsm != null ? `${fmtNumber(k.gsm)} GSM` : null,
      k.ply ? k.ply.toUpperCase() : null,
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const uoms = [...new Set(dc.lines.map((l) => l.uom).filter(Boolean))];
  const companyName = cs("company_name") ?? cs("company_short_name") ?? "RAAGAM EXPORTS";

  /* A KNITTER'S DC prints the spec §5 job-work challan (doc/process/knitting update.md); every
     other process DC keeps the sheet below, unchanged. */
  if (knitting) {
    const extra = await loadKnitChallanExtras(s, dc);
    return (
      <div>
        {/* Reached from the Knitting Analysis' report strip (user 2026-11-12), so Back returns there
            when the DC carries one knitting order; a DC for several orders goes back to the DC list. */}
        <PoPrintToolbar
          // A knitting order's DC goes back to the Knitting Orders list in ONE click (user 2026-11-21) —
          // via the Knitting Analysis it took three Backs. A Purchase Job Work DC is unchanged.
          backHref={koList.length ? "/process/knitting-hub" : "/stores/process-dc"}
          backLabel={koList.length ? "Knitting Orders" : "Job Work DC"}
          printable={dc.status !== "draft"}
        />
        <DocumentPrintStyles scope="po" />
        <KnitJobWorkChallan
          dc={dc}
          company={{
            name: companyName,
            unit: u?.name ?? null,
            logo: letterheadLogoOf(c),
            address: registeredAddressOf(c),
            phone: cs("phone") ?? cs("mobile"),
            email: cs("email"),
            gstin: u?.gst_number ?? cs("gstin"),
          }}
          vendor={{
            name: v?.name ?? dc.vendor_name,
            address: vendorAddress,
            gstin: v?.gst_no ?? null,
            place: extra.party ?? a?.config_lookups?.name ?? null,
          }}
          fabrics={extra.fabrics}
          lines={extra.lines}
          koNos={[...new Set(koList.map((k) => k.order_code).filter((x): x is string => !!x))]}
          reNos={[...new Set(koList.map((k) => k.re_no).filter((x): x is string => !!x))]}
          preparedBy={preparedBy}
        />
      </div>
    );
  }

  const proc = await loadProcessingExtras(s, dc);
  const specOfLine = (l: (typeof dc.lines)[number]) => (proc && l.process_order_line_id ? proc.byLine.get(l.process_order_line_id) : undefined);
  const anyColour = !!proc && dc.lines.some((l) => specOfLine(l)?.colour || specOfLine(l)?.shade);
  const anyTarget = !!proc && dc.lines.some((l) => specOfLine(l)?.gsm != null || specOfLine(l)?.dia);
  const facts = presentFacts([
    {
      label: "Sent to (processor)",
      value: v?.name ?? dc.vendor_name,
      sub: [vendorAddress, v?.gst_no ? `GSTIN ${v.gst_no}` : null].filter(Boolean).join(" · ") || undefined,
    },
    {
      label: proc?.chain.length ? "Process Chain" : "Process",
      value: proc?.chain.length
        ? proc.chain.map((c) => c.name.toUpperCase()).join(" → ")
        : (proc?.process ?? dc.process_type ?? "").toUpperCase(),
      sub: proc?.chain.length
        ? `${proc.chain.length} steps at one processor · received once after the last` +
          (proc.chain.some((c) => c.loss > 0) ? ` · loss ${proc.chain.map((c) => `${fmtNumber(c.loss)}%`).join(" + ")}` : "")
        : undefined,
    },
    { label: "DC Date", value: dc.dc_date ? fmtDate(dc.dc_date) : null, mono: true },
    { label: manyOrders ? "Knitting Orders" : "Process Order", value: manyOrders ? koList.map((k) => k.order_code ?? "").join(", ") : dc.process_order_code, mono: true },
    { label: "RE No", value: manyOrders ? [...new Set(koList.map((k) => k.re_no).filter(Boolean))].join(", ") : dc.order_no, mono: true },
    { label: "Expected Return", value: dc.expected_return_date ? fmtDate(dc.expected_return_date) : null, mono: true },
    { label: "Vehicle No", value: dc.vehicle_no, mono: true },
    { label: "Transporter", value: dc.transporter },
    { label: "E-way Bill No", value: dc.eway_bill_no, mono: true },
  ]);

  return (
    <div>
      {/* A processing delivery's DC goes back to Process ▸ Processing; any other to the DC list. */}
      <PoPrintToolbar
        backHref={proc ? "/process/processing-delivery" : "/stores/process-dc"}
        backLabel={proc ? "Processing Delivery" : "Job Work DC"}
        printable={dc.status !== "draft"}
        autoPrint={autoPrint}
      />
      <DocumentPrintStyles scope="po" />
      <article className="po-sheet mx-auto max-w-[1100px] space-y-3 bg-white pb-6 text-[12px] text-[#17202b]">
        <div className="po-keep">
          <SheetMasthead
            company={{ name: companyName, unit: u?.name ?? null, logo: letterheadLogoOf(c) }}
            kind={dc.knit_transfer_from ? "Yarn Transfer at Knitter — not a transport challan" : "Delivery Challan — Job Work"}
            reNo={dc.code}
            meta={<span className="tabular-nums">{fmtDate(dc.dc_date)}</span>}
            dense
          />
          <CompanyLine
            company={{
              address: registeredAddressOf(c),
              phone: cs("phone") ?? cs("mobile"),
              email: cs("email"),
              gstin: u?.gst_number ?? cs("gstin"),
            }}
          />
          <OrderFacts facts={facts} dense />
        </div>

        <SectionCard
          dense
          title="Goods sent for job work"
          total={fmtNumber(total)}
          totalLabel="Total qty"
          note="Goods sent for job work and to be returned after processing — not for sale."
        >
          <ReportTable bare>
            <thead>
              <tr>
                <Th right>#</Th>
                <Th>Item</Th>
                <Th>HSN</Th>
                <Th>Lot No</Th>
                {anyColour ? <Th>Colour · Shade</Th> : null}
                {anyTarget ? <Th>Target GSM · Dia</Th> : null}
                {knitting ? <Th right>Bags</Th> : null}
                <Th right>Qty</Th>
              </tr>
            </thead>
            <tbody>
              {dc.lines.map((l, i) => (
                <tr key={l.id} style={stripeRow(i)} className="po-keep align-top">
                  <Td right>
                    <span className="text-[#7b8594]">{i + 1}</span>
                  </Td>
                  <Td>
                    <span className="font-semibold">{l.item_name}</span>
                    {l.knit ? (
                      <>
                        <div className="text-[10.5px] text-[#4b5563]">
                          {fmtNumber(l.knit.blend_pct)}% of {l.knit.fabric}
                        </div>
                        {specOf(l) ? <div className="text-[10.5px] text-[#4b5563]">{specOf(l)}</div> : null}
                        {manyOrders && l.knit ? (
                          <div className="text-[10.5px] font-semibold text-[#4b5563]">
                            {l.knit.order_code ?? ""}
                            {l.knit.re_no ? ` · RE ${l.knit.re_no}` : ""}
                          </div>
                        ) : null}
                      </>
                    ) : null}
                    {specOfLine(l)?.re ? <div className="text-[10.5px] font-semibold text-[#4b5563]">RE {specOfLine(l)!.re}</div> : null}
                  </Td>
                  <Td mono>{l.hsn ?? ""}</Td>
                  <Td>{l.lot_no ?? ""}</Td>
                  {anyColour ? (
                    <Td>
                      <span className="font-semibold">{specOfLine(l)?.colour ?? ""}</span>
                      {specOfLine(l)?.shade ? <div className="text-[10.5px] text-[#4b5563]">{specOfLine(l)!.shade}</div> : null}
                    </Td>
                  ) : null}
                  {anyTarget ? (
                    <Td>
                      {[specOfLine(l)?.gsm != null ? `${fmtNumber(specOfLine(l)!.gsm!)} GSM` : null, specOfLine(l)?.dia ?? null].filter(Boolean).join(" · ")}
                    </Td>
                  ) : null}
                  {knitting ? <Td right>{l.bags ?? ""}</Td> : null}
                  <Td right>
                    {fmtNumber(l.sent_qty)} <span className="text-[10.5px] text-[#7b8594]">{l.uom ?? ""}</span>
                  </Td>
                </tr>
              ))}
              <tr style={totalRowStyle()} className="font-semibold">
                <Td colSpan={4 + (anyColour ? 1 : 0) + (anyTarget ? 1 : 0)} right>
                  Total
                </Td>
                {knitting ? <Td right>{bagsTotal || ""}</Td> : null}
                <Td right>
                  {fmtNumber(total)}
                  {uoms.length === 1 ? <span className="text-[10.5px] text-[#7b8594]"> {uoms[0]}</span> : null}
                </Td>
              </tr>
            </tbody>
          </ReportTable>
        </SectionCard>

        <div className="po-keep">
          <SignOff
            dense
            cells={[
              ["Prepared By", preparedBy],
              ["Checked By", null],
              ["Received By", "Name · Mobile No · Sign"],
              ["Authorised Signatory", `For ${companyName}`],
            ]}
          />
        </div>
      </article>
    </div>
  );
}
