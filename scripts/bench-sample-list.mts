/**
 * Sample Entry list at 10,000 rows — OLD (every row to the browser) vs NEW (one
 * page). Local only: generated rows, no database. Run from the repo root:
 *   npx tsx scripts/bench-sample-list.mts
 *
 * Measures the three costs that grow with the row count:
 *  1. what the server sends the browser (the rows' JSON — the RSC payload's bulk),
 *  2. the browser's work per keystroke / filter click (search + facets + counts),
 *  3. building and rendering the table rows (React, to HTML — a stand-in for the
 *     work `DataTable` does: it builds every <tr> and card even when it shows 30).
 */
import { createElement as h } from "react";
import { renderToString } from "react-dom/server";

type Row = {
  id: string; code: string; received_date: string; customer_id: string; customer_name: string;
  enquiry_against: string; enquiry_action: string; season: string; season_year: number;
  style_count: number; sample_qty: number; billable_count: number; is_draft: boolean;
  created_at: string; created_by: string; created_by_name: string;
  locked_reason: string | null; costing_stage: "approved" | "costing" | null;
};

const N = 10_000;
const PAGE = 30;
const customers = Array.from({ length: 120 }, (_, i) => `CUSTOMER ${i} EXPORTS PVT LTD`);
const rows: Row[] = Array.from({ length: N }, (_, i) => ({
  id: crypto.randomUUID(),
  code: `SMP/26-27/${String(i + 1).padStart(5, "0")}`,
  received_date: `2026-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`,
  customer_id: crypto.randomUUID(),
  customer_name: customers[i % customers.length],
  enquiry_against: i % 3 ? "customer_request" : "new_development",
  enquiry_action: i % 2 ? "quote_and_development" : "development",
  season: `Q${(i % 4) + 1}`,
  season_year: 2026 + (i % 2),
  style_count: 1 + (i % 3),
  sample_qty: 5 + (i % 60),
  billable_count: i % 4 === 0 ? 1 : 0,
  is_draft: i % 25 === 0,
  created_at: new Date(Date.UTC(2026, 9, 1) + i * 60_000).toISOString(),
  created_by: crypto.randomUUID(),
  created_by_name: `USER ${i % 15}`,
  locked_reason: i % 7 === 0 ? "SMP/26-27/x is approved by the buyer, so its entry is locked. A price, fabric or trim change goes through its costing's Raise Revise." : null,
  costing_stage: i % 7 === 0 ? "approved" : i % 5 === 0 ? "costing" : null,
}));

const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
const time = (label: string, runs: number, fn: () => unknown) => {
  fn(); // warm
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) fn();
  const ms = (performance.now() - t0) / runs;
  return { label, ms };
};

// 1. Payload
const oldBytes = Buffer.byteLength(JSON.stringify(rows));
const newBytes = Buffer.byteLength(JSON.stringify({ rows: rows.slice(0, PAGE), total: N, counts: { updated: 9600, draft: 400 } }));

// 2. Per-keystroke browser work (the old screen's `searched` + counts + `filtered`)
const keystroke = () => {
  const needle = "customer 4";
  const searched = rows.filter(
    (r) => r.enquiry_against === "customer_request" && [r.code, r.customer_name].some((v) => v.toLowerCase().includes(needle)),
  );
  const counts = { updated: searched.filter((r) => !r.is_draft).length, draft: searched.filter((r) => r.is_draft).length };
  return [searched.filter((r) => !r.is_draft), counts];
};
const ks = time("old: search + filter + counts over 10,000 rows (per keystroke)", 50, keystroke);

// 3. Building + rendering the rows (11 cells: 8 fields + 3 row icons, plus a mobile card each)
const cells = (r: Row) => [
  r.code, r.received_date, r.customer_name, r.enquiry_against, r.enquiry_action,
  `${r.season} ${r.season_year}`, String(r.style_count), String(r.sample_qty),
];
const table = (rs: Row[]) =>
  h("div", null,
    h("table", null, h("tbody", null, rs.map((r) =>
      h("tr", { key: r.id }, ...cells(r).map((c, i) => h("td", { key: i, className: "px-3 py-2 text-xs" }, c)),
        ...["report", "edit", "delete"].map((a) => h("td", { key: a }, h("button", { "aria-label": a, title: r.locked_reason ?? a }, a))))))),
    h("div", { className: "md:hidden" }, rs.map((r) => h("div", { key: r.id }, cells(r).join(" · ")))));
const rOld = time("old: build + render all 10,000 rows (DataTable builds every row, shows 30)", 5, () => renderToString(table(rows)));
const rNew = time("new: build + render one page of 30", 200, () => renderToString(table(rows.slice(0, PAGE))));
const htmlOld = renderToString(table(rows)).length;
const htmlNew = renderToString(table(rows.slice(0, PAGE))).length;

console.log(`\nSample Entry list — ${N.toLocaleString()} generated rows, page of ${PAGE}\n`);
console.log(`1. Sent to the browser (rows JSON)   old ${kb(oldBytes).padStart(10)}   new ${kb(newBytes).padStart(8)}   (${Math.round(oldBytes / newBytes)}× smaller)`);
console.log(`   Table HTML built                  old ${kb(htmlOld).padStart(10)}   new ${kb(htmlNew).padStart(8)}`);
console.log(`2. ${ks.label}: ${ks.ms.toFixed(2)} ms  (new: 0 ms in the browser — a WHERE in the database)`);
console.log(`3. ${rOld.label}: ${rOld.ms.toFixed(1)} ms`);
console.log(`   ${rNew.label}: ${rNew.ms.toFixed(2)} ms`);
console.log(`\nNode on this PC, not a browser: a browser also parses the payload and lays out the DOM,`);
console.log(`so read these as the size of the difference, not exact page-load times.\n`);
