/**
 * Orders ▸ Fabric BOM ▸ FILL FROM APPROVED SAMPLE (user 2026-11-16: "fabric
 * costing details to the fabric plan, fetch all possible data").
 *
 * The order's style lines name the buyer-approved sample costing they were
 * quoted from (`sample_cost_sheet_id`, 0850). The costing's Fabric tab already
 * says, per fabric STRUCTURE, which panels are cut from it, their weight per
 * size, their measurements, and the process route the fabric was priced on.
 * This decides where each of those facts lands on the Fabric BOM.
 *
 * ## WHAT LANDS WHERE
 *
 *   Manual entry   ← one costing weight line (a piece's component SET on one
 *                    fabric) fills ONE entry of the same style and structure —
 *                    the one sharing the most panels, as the Pattern Sheet fill
 *                    matches (`planPatternFill`, pattern-fill.ts)
 *     Components   ← the line's component_ids under its piece's coordinate —
 *                    only on an entry with none, and never a panel another
 *                    entry already covers (the "no duplicate component
 *                    allocation" rule, manual.ts `takenPanels`)
 *     Size Wise    ← on, when the costing weighed each size by name; off when
 *                    one line answers every size — only on an entry with no
 *                    size figure typed yet
 *     Grams        ← the costing's grams (L × W × GSM ÷ 10 000 when all three
 *                    are in, else the typed weight — calc.ts `gramsOf`)
 *     Length       ← length_cm  } the Calculated mode's own two inputs, in the
 *     Table width  ← width_cm   } same centimetres (manual.ts `calculatedGrams`)
 *   Fabric Process ← the costing fabric's process lines in their order, on a
 *                    fabric whose route is EMPTY; each step's Stage only where
 *                    the Process master pins it (`stepStages`)
 *
 * ## WHAT DOES NOT, AND WHY (said in the screen's "Check these" note where the operator has something to do)
 *
 *   - A NEW ENTRY. A Manual entry is a FABRIC (an item), and the costing names
 *     only a structure (0698: a costing is priced before the cloth exists).
 *     Manual lists an entry per fabric the Components tab names, so the fabric
 *     is named there and this fills it; a structure with no entry is reported.
 *   - GSM. Manual reads GSM off the order (2026-09-04), it has no field.
 *   - Component Proc. Loss % from the weight line's Wastage %. The costing
 *     stopped pricing that column on 2026-10-17 (rows still carry the old
 *     default 3), so it is not a loss anybody chose.
 *   - The fabric's Process Loss %. It is ONE figure for the whole route; the
 *     route holds a loss per step, and splitting it would be inventing them.
 *   - Yarn composition. The Fabric BOM derives its yarns from the FABRIC
 *     master's composition; it has no composition of its own to fill, and
 *     nothing needs doing — so it is not said either.
 *   - Rates. The Order Budget takes the sample's rates itself (`rates.ts`).
 *   - Requirements and yarn purchase quantities — derived; the BOM's own
 *     recalculation makes them from what is filled here.
 *
 * BLANK FIELDS ONLY, NOTHING SAVED HERE. The screen applies the plan; Save
 * stores it through the BOM's own save and `assertOrderWritable(orderId,
 * "fabric_bom")`. PURE — no React, no database.
 */

import { panelKeyOf, type ManualPanel } from "@/lib/orders/fabric-bom/manual";

// ---------------------------------------------------------------------------
// What the server action hands the screen
// ---------------------------------------------------------------------------

/** One costing weight line, already resolved to numbers. */
export type SampleFabricWeight = {
  coordinate_id: string | null;
  component_ids: string[];
  /** The style size by name; null = every size. */
  size_name: string | null;
  grams: number | null;
  length_cm: number | null;
  width_cm: number | null;
};

export type SampleFabricProcess = { process_id: string | null; name: string };

export type SampleFabric = {
  /** The STRUCTURE (a FABRIC-class category, 0698). */
  structure_id: string | null;
  structure_name: string | null;
  quality: string;
  /** A finished roll bought from a mill (Direct rate) — no knitting. Only ever true
   *  for a CALCULATED costing: there the flag is the operator saying "bought in". */
  is_direct: boolean;
  /**
   * The costing was DIRECT (0941): every fabric is one typed ₹ / kg, and the flag
   * above says nothing about how the cloth is made — a Direct sheet sets it on every
   * fabric to price by the typed rate (doc/sample/ai-costing-implementation-plan.md,
   * Part D: the fill told the planner such a fabric was "bought as a finished roll").
   * Its route is simply not on the sample.
   */
  priced_all_in?: boolean;
  process_loss_pct: number | null;
  /** Priced as a rate on the costing (no process line of its own). */
  knitting_rated: boolean;
  processes: SampleFabricProcess[];
  yarns: { item_id: string | null; name: string; mix_pct: number | null }[];
  weights: SampleFabricWeight[];
};

export type StyleSampleFabrics = {
  /** The style line's ref, normalised (trimmed, upper-cased). */
  style_ref_no: string;
  /** "SMP/26-27/0042 · CST/26-27/0007", for the messages. */
  label: string;
  fabrics: SampleFabric[];
};

// ---------------------------------------------------------------------------
// What the planner needs of the screen
// ---------------------------------------------------------------------------

export type FillSize = { size_id: string | null; grams: string; length: string; table_width: string };

export type FillEntry = {
  key: string;
  style_ref_no: string;
  structure_id: string | null;
  item_id: string | null;
  panels: ManualPanel[];
  size_wise: boolean;
  sizes: FillSize[];
};

export type FillContext = {
  /** `entriesForStyle`'s rule — a blank style on a one-style order is that style. */
  sameStyle: (entryStyle: string, sampleStyle: string) => boolean;
  /** The style's sizes in the order, with their names. */
  orderSizes: (styleRef: string) => { size_id: string; label: string }[];
  /** Is this panel already covered by another entry of the style? */
  panelTakenElsewhere: (entryKey: string, styleRef: string, p: ManualPanel) => boolean;
  /** Why this fabric's route may not be filled (has steps, split, both layouts) — null = fill it. */
  routeBlocked: (itemId: string) => "has_steps" | string | null;
  /** The stages a process may run in, each with its rank (`stageRank`); [] = unclassified. */
  stagesOf: (processId: string) => { id: string; rank: number | null }[];
  /** The master's one Knitting process, when there is exactly one. */
  knittingProcessId: string | null;
  isKnitting: (processId: string) => boolean;
};

export type EntryPatch = {
  key: string;
  panels?: ManualPanel[];
  size_wise?: boolean;
  /** Per size: only the cells that were blank. A size the entry has no row for yet is created. */
  sizes: { size_id: string; grams?: string; length?: string; table_width?: string }[];
};

export type RouteFill = { item_id: string; steps: { process_id: string; stage_id: string | null }[] };

export type FabricFillPlan = {
  entries: EntryPatch[];
  routes: RouteFill[];
  /** Steps added with no Stage — the master lets the process run in more than one. */
  unstaged: number;
  /** Entries that already held every figure the costing has. */
  kept: number;
  /**
   * "Check these" — one short line per thing left for the operator, each naming
   * its fabric and what to do. NOT an error: the fill worked; these are the
   * parts a sample cannot answer. The sample is named once, in `sampleLabels`.
   */
  notes: string[];
  /** The samples the fill read ("SMP/26-27/0042 · CST/26-27/0007 r2"), for the heading. */
  sampleLabels: string[];
};

// ---------------------------------------------------------------------------

const up = (v: string | null | undefined) => (v ?? "").trim().toUpperCase();
const txt = (n: number | null) => (n == null ? "" : String(Math.round(n * 1000) / 1000));
const blank = (v: string | null | undefined) => !(v ?? "").trim();

/** A costing fabric's weight lines grouped by the panel SET they weigh — one Manual entry each. */
type PanelGroup = { panels: ManualPanel[]; weights: SampleFabricWeight[] };

function groupsOf(f: SampleFabric): PanelGroup[] {
  const out = new Map<string, PanelGroup>();
  for (const w of f.weights) {
    const panels = [...new Set(w.component_ids)].map((c) => ({ coordinate_id: w.coordinate_id, component_id: c }));
    const k = panels.map(panelKeyOf).sort().join(",");
    const g = out.get(k) ?? { panels, weights: [] };
    g.weights.push(w);
    out.set(k, g);
  }
  return [...out.values()];
}

/**
 * EACH STEP'S STAGE, WHERE THE MASTER PINS IT. A process classified for one
 * stage takes it; one allowed in several takes the earliest that does not go
 * back past the step before (a route only moves forward, `stageRegressionBlocked`);
 * an unclassified one inherits the step before's. Anything else stays null for
 * the operator — the Save gate names it, so a guess never reaches the Fabric Plan.
 */
export function stepStages(processIds: readonly string[], stagesOf: FillContext["stagesOf"]): (string | null)[] {
  const out: (string | null)[] = [];
  let prev: { id: string; rank: number | null } | null = null;
  for (const pid of processIds) {
    const roles = stagesOf(pid);
    let pick: { id: string; rank: number | null } | null = null;
    if (roles.length === 0) pick = prev;
    else if (roles.length === 1) pick = roles[0];
    else {
      const floor: number = prev?.rank ?? -Infinity;
      const ok: { id: string; rank: number | null }[] = roles
        .filter((r) => r.rank != null && r.rank >= floor)
        .sort((a, b) => (a.rank as number) - (b.rank as number));
      pick = prev && roles.some((r) => r.id === prev!.id) ? prev : (ok[0] ?? null);
    }
    out.push(pick?.id ?? null);
    if (pick) prev = pick;
  }
  return out;
}

export function sampleFabricBomFill(
  entries: readonly FillEntry[],
  samples: readonly StyleSampleFabrics[],
  ctx: FillContext,
): FabricFillPlan {
  const plan: FabricFillPlan = { entries: [], routes: [], unstaged: 0, kept: 0, notes: [], sampleLabels: [] };
  const used = new Set<string>();
  const routed = new Set<string>();
  const said = new Set<string>();
  const note = (s: string) => {
    if (!said.has(s)) {
      said.add(s);
      plan.notes.push(s);
    }
  };

  for (const s of samples) {
    if (!plan.sampleLabels.includes(s.label)) plan.sampleLabels.push(s.label);
    for (const f of s.fabrics) {
      const what = f.structure_name ?? "A fabric";
      if (!f.structure_id) {
        note("A fabric with no structure on the sample: name its structure on the sample costing");
        continue;
      }
      const mine = entries.filter((e) => ctx.sameStyle(e.style_ref_no, s.style_ref_no) && e.structure_id === f.structure_id);
      if (mine.length === 0) {
        note(`${what}: pick its fabric on the Components tab, then fill again`);
        continue;
      }

      // ---- Manual entries: one panel group → one entry ----
      const groups = groupsOf(f);
      for (const g of groups) {
        const want = new Set(g.panels.map(panelKeyOf));
        let best: FillEntry | null = null;
        let bestOverlap = -1;
        for (const e of mine) {
          if (used.has(e.key)) continue;
          const overlap = e.panels.filter((p) => want.has(panelKeyOf(p))).length;
          // An entry with panels that share none of these is another part of the garment.
          if (e.panels.length > 0 && overlap === 0) continue;
          if (overlap > bestOverlap) {
            best = e;
            bestOverlap = overlap;
          }
        }
        if (!best) {
          note(`${what}: add an entry for the other panels, then fill again`);
          continue;
        }
        used.add(best.key);
        const patch = entryPatch(best, g, s, ctx, note, what);
        if (patch) plan.entries.push(patch);
        else plan.kept += 1;
      }

      // ---- Fabric Process: the costing's route, on an empty one ----
      const items = [...new Set(mine.map((e) => e.item_id).filter((v): v is string => !!v))];
      const ids = f.processes.map((p) => p.process_id).filter((v): v is string => !!v);
      const unnamed = f.processes.filter((p) => !p.process_id && p.name.trim());
      if (unnamed.length) note(`${what}: add ${unnamed.map((p) => p.name.trim()).join(", ")} to the route by hand (not on the Process master)`);
      if (!f.is_direct && f.knitting_rated && !ids.some((id) => ctx.isKnitting(id)) && ctx.knittingProcessId) {
        ids.unshift(ctx.knittingProcessId);
      }
      if (f.priced_all_in) note(`${what}: priced as one ₹ / kg on a Direct costing, so the sample has no route for it; set its steps on Fabric Process`);
      else if (f.is_direct) note(`${what}: bought as a finished roll; add its purchase step on Fabric Process`);
      if (ids.length) {
        const stages = stepStages(ids, ctx.stagesOf);
        for (const item of items) {
          if (routed.has(item)) continue;
          routed.add(item);
          const why = ctx.routeBlocked(item);
          if (why === "has_steps") continue; // the operator's route stands
          if (why) {
            note(`${what}: route not filled, ${why}`);
            continue;
          }
          plan.routes.push({ item_id: item, steps: ids.map((process_id, i) => ({ process_id, stage_id: stages[i] })) });
          plan.unstaged += stages.filter((x) => x == null).length;
        }
      }
      if (f.process_loss_pct != null && f.process_loss_pct > 0) {
        note(`Loss % (${what}): the sample has ${f.process_loss_pct}% for the whole route; enter each step's loss on Fabric Process`);
      }
      /* The yarn mix needs nothing doing: the BOM reads its yarns from the fabric
         item's own composition (user 2026-11-16: not a line to show). */
    }
  }
  return plan;
}

function entryPatch(
  e: FillEntry,
  g: PanelGroup,
  s: StyleSampleFabrics,
  ctx: FillContext,
  note: (s: string) => void,
  what: string,
): EntryPatch | null {
  const patch: EntryPatch = { key: e.key, sizes: [] };
  const styleRef = e.style_ref_no.trim() || s.style_ref_no;

  if (e.panels.length === 0 && g.panels.length > 0) {
    const free = g.panels.filter((p) => !ctx.panelTakenElsewhere(e.key, styleRef, p));
    if (free.length < g.panels.length) {
      const n = g.panels.length - free.length;
      note(`${what}: ${n} component${n === 1 ? " is" : "s are"} already on another entry, left there`);
    }
    if (free.length) patch.panels = free;
  }

  const sizes = ctx.orderSizes(styleRef);
  const byLabel = new Map(sizes.map((z) => [up(z.label), z.size_id]));
  const every = g.weights.filter((w) => !w.size_name);
  const named = g.weights.filter((w) => w.size_name);
  const unknown = [...new Set(named.map((w) => up(w.size_name)).filter((n) => !byLabel.has(n)))];
  if (unknown.length) note(`${what}: size${unknown.length === 1 ? "" : "s"} ${unknown.join(", ")} on the sample ${unknown.length === 1 ? "is" : "are"} not on this order, left out`);

  // The figure for each order size: its own line, else the every-size line.
  const figure = new Map<string, SampleFabricWeight>();
  for (const z of sizes) {
    const own = named.find((w) => up(w.size_name) === up(z.label));
    const any = own ?? every[0];
    if (any) figure.set(z.size_id, any);
  }
  if (figure.size === 0) return patch.panels ? patch : null;

  const untouched = e.sizes.every((z) => blank(z.grams) && blank(z.length) && blank(z.table_width));
  if (untouched) {
    const sizeWise = named.length > 0;
    if (sizeWise !== e.size_wise) patch.size_wise = sizeWise;
  }
  const held = new Map(e.sizes.map((z) => [z.size_id ?? "", z]));
  for (const [size_id, w] of figure) {
    const h = held.get(size_id);
    const cell: EntryPatch["sizes"][number] = { size_id };
    if (w.grams != null && blank(h?.grams)) cell.grams = txt(w.grams);
    if (w.length_cm != null && blank(h?.length)) cell.length = txt(w.length_cm);
    if (w.width_cm != null && blank(h?.table_width)) cell.table_width = txt(w.width_cm);
    if (cell.grams || cell.length || cell.table_width) patch.sizes.push(cell);
  }
  return patch.panels || patch.size_wise !== undefined || patch.sizes.length ? patch : null;
}
