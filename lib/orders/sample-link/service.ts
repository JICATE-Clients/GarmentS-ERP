"use server";

import { createAdminClient, createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { isInactive } from "@/lib/masters/inactive";
import { sampleOptionLabel, type ApprovedSampleOption, type SampleOrderSeed } from "./types";
import { sampleTrimConsumption, sampleTrimCostPerPiece, sampleTrimUnitRate } from "./trims";
import { listSampleStyleProcesses } from "@/lib/sales/sample-entry/style-processes";
import { matchFabricItem, type FabricItemCandidate } from "./fabric-item-match";

// ============================================================================
// Order Entry ▸ Style line ▸ "Fetch from Approved Sample / Costing" (spec
// 2026-11-16). Read only — nothing here writes. The screen stores the picked
// `cost_sheets.id` on the style line (0850) and prefills BLANK fields from the
// seed; the order's own Save writes them.
//
// THE SAME SHAPE AS `sq-copy.ts` ("Copy From SQ No"), and for its reasons:
//
//  * NAMES AND IDS ARE RESOLVED HERE, NOT ON THE SCREEN. The costing lives in
//    the SALES tables (`styles`, `style_sizes`, `sample_costing_*`); the order
//    lives in the ORDERS tables (`garment_styles`, `config_lookups` sizes). The
//    two do not share a style table, so only the masters both sides point at
//    carry over by id — a fabric STRUCTURE is a `categories` row on both
//    (0698 · 0405). Everything else is matched by name, and
//  * IT ABSTAINS RATHER THAN GUESSES. A name matching no master — or matching
//    two — resolves to null and the row still comes back with the words, so the
//    screen can say what the sample said and leave the pick to the operator.
//
// A FAILED QUERY IS AN ERROR, NEVER AN EMPTY LIST: "no approved samples" is a
// real answer an operator would believe.
//
// RLS: the reads run as the operator. `cost_sheets` and the `sample_costing_*`
// tables are Sales data, so an Orders user whose role cannot read Sales sees
// an empty list — not an error, and not something this file can widen.
// ============================================================================

type One<T> = T | T[] | null;
const one = <T,>(v: One<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);
const norm = (v: string | null | undefined) => (v ?? "").trim().toUpperCase();
const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const bySno = <T extends { sno?: number | null }>(xs: T[] | null | undefined): T[] =>
  [...(xs ?? [])].sort((a, b) => (a.sno ?? 0) - (b.sno ?? 0));

/**
 * The approved sample costings an order line can be based on.
 *
 * `costing_type = 'sample'` AND `status = 'approved'` — which already excludes
 * `superseded` (a revised-away version) and every draft. Not narrowed by
 * customer in SQL unless asked: the order's Customer is a header field still
 * being chosen, so the screen narrows the list it holds (the
 * `samplesForCustomer` rule) and keeps the one a line already holds.
 *
 * `customerId` is `opportunities.customer_id` (→ customers), the same master
 * the order header's Customer points at.
 */
export async function listApprovedSampleCostings(
  customerId?: string | null,
): Promise<{ ok: true; rows: ApprovedSampleOption[] } | { ok: false; error: string }> {
  if (!(await can("orders", "view"))) return { ok: false, error: "Forbidden" };
  const s = await createClient();
  const { data, error } = await s
    .from("cost_sheets")
    .select(
      "id, code, version, is_draft, created_at, " +
        "opp:opportunities!opportunity_id(code, customer_id), style:styles!style_id(name)",
    )
    .eq("costing_type", "sample")
    .eq("status", "approved")
    .order("created_at", { ascending: false });
  if (error) return { ok: false, error: `Could not load approved sample costings: ${error.message}` };

  type Row = {
    id: string;
    code: string | null;
    version: number | null;
    is_draft: boolean | null;
    opp: One<{ code: string | null; customer_id: string | null }>;
    style: One<{ name: string | null }>;
  };
  const rows = ((data ?? []) as unknown as Row[])
    .filter((r) => !r.is_draft)
    .map((r): ApprovedSampleOption => {
      const opp = one(r.opp);
      const styleName = (one(r.style)?.name ?? "").trim();
      return {
        id: r.id,
        label: sampleOptionLabel(opp?.code ?? null, styleName || null),
        smp_no: opp?.code ?? null,
        style_name: styleName,
        costing_code: r.code,
        version: r.version ?? 1,
        buyer_id: opp?.customer_id ?? null,
      };
    })
    .filter((r) => !customerId || r.buyer_id === customerId || r.buyer_id === null);
  return { ok: true, rows };
}

/**
 * What one approved sample costing hands an order's style line.
 *
 * Field by field (the screen fills BLANKS only):
 *
 *  - style_name / description ← the sample STYLE (`styles.name`, `.description`).
 *  - style_category_id        ← the sample style's OWN category (Sample Entry's
 *    Style Category, 0951). Only when it has none (a sample entered before
 *    2026-12-01): the Garment master category of the ORDER-SIDE style of the
 *    same name (`garment_styles.style_name`, unblocked), and only when exactly
 *    ONE such style exists — two same-named masters abstain.
 *  - sizes                    ← Sample Entry's ticked sizes (`style_sizes`, by
 *    NAME, entry order), else the size names the costing weighed. The screen
 *    resolves names against its own size list.
 *  - fob_price                ← `cost_sheets.target_fob`, the QUOTED price (a
 *    set's price on a SET) in `currency_code`. Not `computed_fob`: the order
 *    carries what the buyer agreed, not what the sheet calculated.
 *  - fabrics                  ← `sample_costing_fabrics`: `fabric_id` IS the
 *    structure category (0698) and carries over by id; GSM is the weights'
 *    figure when every weight of that fabric agrees, else Sample Entry's GSM
 *    for that structure, else null; composition is the master whose name is the
 *    typed Quality, if exactly one is; processes are the fabric's route names.
 *  - trims                    ← `sample_costing_trims` through trims.ts
 *    (`sampleTrimConsumption` / `sampleTrimUnitRate` / `sampleTrimCostPerPiece`)
 *    — the one rule the Material BOM and Budget also read.
 */
export async function loadSampleOrderSeed(
  costSheetId: string,
): Promise<{ ok: true; data: SampleOrderSeed } | { ok: false; error: string }> {
  if (!(await can("orders", "view"))) return { ok: false, error: "Forbidden" };
  const s = await createClient();

  const { data, error } = await s
    .from("cost_sheets")
    .select(
      "id, costing_type, status, currency_code, target_fob, style_id, " +
        "opp:opportunities!opportunity_id(code, customer_id, merchandiser_id, season_year, season:seasons!season_id(season, season_name)), " +
        "style:styles!style_id(name, description, article_no, unit_kind, order_qty, image_url, style_category_id, " +
        // `!style_category_id`: `styles` has TWO FKs to categories since 0951 (check-embeds.mjs).
        "scat:categories!style_category_id(name), sizes:style_sizes(sno, garment_size), " +
        "structures:sample_style_fabric_structures(sno, structure_id, gsm, composition_id), " +
        "coordinates:sample_style_coordinates(sno, coordinate_id), combos:style_combos(sno, combo), " +
        "files:sample_style_files(sno, doc_kind, file_name, storage_path, mime_type, size_bytes, is_primary, print_on_report)), " +
        "pieces:sample_costing_pieces(id, sno, coordinate_id, lines:sample_costing_piece_processes(sno, kind, process_id, " +
        "process:processes!process_id(for_garments, for_components))), " +
        "fabrics:sample_costing_fabrics(id, sno, fabric_id, quality, structure:categories!fabric_id(name), " +
        "yarns:sample_costing_fabric_yarns(sno, item_id, yarn_name, mix_pct), " +
        "processes:sample_costing_fabric_processes(sno, process_name, process:processes!process_id(name))), " +
        "weights:sample_costing_component_weights(sno, piece_id, fabric_line_id, component_id, component_ids, size_name, gsm), " +
        "trims:sample_costing_trims(sno, item_id, description, qty, rate, is_direct, pack_price, pack_size)",
    )
    .eq("id", costSheetId)
    .maybeSingle();
  if (error) return { ok: false, error: `Could not read the sample costing: ${error.message}` };
  if (!data) return { ok: false, error: "That sample costing no longer exists, or you cannot read it." };

  type Db = {
    id: string;
    costing_type: string | null;
    status: string | null;
    currency_code: string | null;
    target_fob: number | string | null;
    style_id: string | null;
    opp: One<{
      code: string | null;
      customer_id: string | null;
      merchandiser_id: string | null;
      season_year: number | null;
      season: One<{ season: string | null; season_name: string | null }>;
    }>;
    style: One<{
      name: string | null;
      description: string | null;
      article_no: string | null;
      unit_kind: string | null;
      order_qty: number | string | null;
      /** 0951 — the sample's own Style Category, when Sample Entry set one. */
      style_category_id: string | null;
      scat: One<{ name: string | null }>;
      image_url: string | null;
      sizes: { sno: number | null; garment_size: string | null }[] | null;
      structures:
        | { sno: number | null; structure_id: string | null; gsm: number | string | null; composition_id: string | null }[]
        | null;
      coordinates: { sno: number | null; coordinate_id: string | null }[] | null;
      combos: { sno: number | null; combo: string | null }[] | null;
      files:
        | {
            sno: number | null;
            doc_kind: string | null;
            file_name: string;
            storage_path: string;
            mime_type: string | null;
            size_bytes: number | string | null;
            is_primary: boolean | null;
            print_on_report: boolean | null;
          }[]
        | null;
    }>;
    pieces:
      | {
          id: string;
          sno: number | null;
          coordinate_id: string | null;
          lines:
            | {
                sno: number | null;
                kind: string | null;
                process_id: string | null;
                process: One<{ for_garments: boolean | null; for_components: boolean | null }>;
              }[]
            | null;
        }[]
      | null;
    fabrics:
      | {
          id: string;
          sno: number | null;
          fabric_id: string | null;
          quality: string | null;
          structure: One<{ name: string | null }>;
          processes: { sno: number | null; process_name: string | null; process: One<{ name: string | null }> }[] | null;
          yarns: { sno: number | null; item_id: string | null; yarn_name: string | null; mix_pct: number | string | null }[] | null;
        }[]
      | null;
    weights:
      | {
          sno: number | null;
          piece_id: string | null;
          fabric_line_id: string | null;
          component_id: string | null;
          component_ids: string[] | null;
          size_name: string | null;
          gsm: number | string | null;
        }[]
      | null;
    trims:
      | {
          sno: number | null;
          item_id: string | null;
          description: string | null;
          qty: number | string | null;
          rate: number | string | null;
          is_direct: boolean | null;
          pack_price: number | string | null;
          pack_size: number | string | null;
        }[]
      | null;
  };
  const r = data as unknown as Db;
  /* THE PICKER ONLY OFFERS APPROVED SAMPLE SHEETS, but the id arrives from the
     client — a stale tab could hold one revised since. Refused rather than
     seeded: prefilling an order from a quote the buyer no longer stands behind
     is the mistake the list's filter exists to prevent. */
  if (r.costing_type !== "sample" || r.status !== "approved") {
    return { ok: false, error: "That costing is no longer an approved sample costing — pick the current one." };
  }

  const style = one(r.style);
  const styleName = (style?.name ?? "").trim();

  // ---- sizes: Sample Entry's ticked sizes, else what the costing weighed ----
  const sizes: string[] = [];
  const seenSize = new Set<string>();
  const pushSize = (v: string | null) => {
    const t = (v ?? "").trim();
    if (!t || seenSize.has(norm(t))) return;
    seenSize.add(norm(t));
    sizes.push(t);
  };
  for (const z of bySno(style?.sizes)) pushSize(z.garment_size);
  if (!sizes.length) for (const w of r.weights ?? []) pushSize(w.size_name);

  // ---- the masters only a NAME can reach ------------------------------------
  const qualities = [...new Set((r.fabrics ?? []).map((f) => norm(f.quality)).filter(Boolean))];
  const [gsRes, compRes] = await Promise.all([
    styleName
      ? s
          .from("garment_styles")
          .select("id, style_name, style_category_id, category:categories!garment_styles_style_category_id_fkey(name)")
          .ilike("style_name", styleName)
          .eq("blocked", false)
      : Promise.resolve({ data: [], error: null }),
    qualities.length
      ? /* compositions' flag is `inactive` (garment_styles' is `blocked`) — read
           through isInactive, never a hand-typed column (AGENTS.md "Disabled rows"). */
        s.from("compositions").select("id, name, inactive")
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (gsRes.error) return { ok: false, error: `Could not match the style category: ${gsRes.error.message}` };
  if (compRes.error) return { ok: false, error: `Could not match the compositions: ${compRes.error.message}` };

  type GsRow = { id: string; style_name: string | null; style_category_id: string | null; category: One<{ name: string | null }> };
  /* `ilike` without wildcards is a case-insensitive EQUALS, but `_` and `%` in a
     name are still patterns to it — so the hits are re-tested exactly. */
  const gsHits = ((gsRes.data ?? []) as unknown as GsRow[]).filter((g) => norm(g.style_name) === norm(styleName));
  const gs = gsHits.length === 1 ? gsHits[0] : null;

  const compByName = new Map<string, string | null>();
  for (const c of (compRes.data ?? []) as { id: string; name: string | null; inactive: boolean | null }[]) {
    if (isInactive(c)) continue;
    const k = norm(c.name);
    if (!k) continue;
    // Two compositions of one name: neither is chosen.
    compByName.set(k, compByName.has(k) ? null : c.id);
  }

  // ---- fabrics ---------------------------------------------------------------
  const entryGsm = new Map<string, number>();
  const entryComp = new Map<string, string>();
  for (const st of style?.structures ?? []) {
    if (st.structure_id && st.composition_id && !entryComp.has(st.structure_id)) entryComp.set(st.structure_id, st.composition_id);
    const g = numOrNull(st.gsm);
    if (st.structure_id && g != null && g > 0 && !entryGsm.has(st.structure_id)) entryGsm.set(st.structure_id, g);
  }
  /* THE FABRIC ITEM, by structure + yarn mix (`matchFabricItem`). Three flat
     reads, none an embed: `material_mixings` holds two FKs to `items`, so an
     embed of it is ambiguous (fabric-bom/service.ts getBomYarnComposition). */
  const structIds = [...new Set((r.fabrics ?? []).map((f) => f.fabric_id).filter((x): x is string => !!x))];
  const sampleYarnIds = [
    ...new Set((r.fabrics ?? []).flatMap((f) => (f.yarns ?? []).map((y) => y.item_id)).filter((x): x is string => !!x)),
  ];
  const candidatesByStruct = new Map<string, FabricItemCandidate[]>();
  const yarnName = new Map<string, string>();
  if (structIds.length) {
    const [itemRes, yarnRes] = await Promise.all([
      s.from("items").select("id, name, is_active, category_id").in("category_id", structIds),
      sampleYarnIds.length
        ? s.from("items").select("id, name").in("id", sampleYarnIds)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (itemRes.error) return { ok: false, error: `Could not read the fabric items: ${itemRes.error.message}` };
    if (yarnRes.error) return { ok: false, error: `Could not read the sample's yarns: ${yarnRes.error.message}` };
    for (const y of (yarnRes.data ?? []) as { id: string; name: string | null }[]) yarnName.set(y.id, (y.name ?? "").trim());
    const items = ((itemRes.data ?? []) as { id: string; name: string | null; is_active: boolean | null; category_id: string | null }[])
      .filter((i) => !isInactive(i) && i.category_id);
    const mixRes = items.length
      ? await s.from("material_mixings").select("item_id, component_item_id, blend_pct").in("item_id", items.map((i) => i.id))
      : { data: [], error: null };
    if (mixRes.error) return { ok: false, error: `Could not read the fabric compositions: ${mixRes.error.message}` };
    const mixOf = new Map<string, FabricItemCandidate["mixings"]>();
    for (const m of (mixRes.data ?? []) as { item_id: string | null; component_item_id: string | null; blend_pct: number | string | null }[]) {
      if (!m.item_id || !m.component_item_id) continue;
      mixOf.set(m.item_id, [...(mixOf.get(m.item_id) ?? []), { yarn_id: m.component_item_id, blend_pct: numOrNull(m.blend_pct) }]);
    }
    for (const i of items) {
      const list = candidatesByStruct.get(i.category_id as string) ?? [];
      list.push({ id: i.id, name: (i.name ?? "").trim(), mixings: mixOf.get(i.id) ?? [] });
      candidatesByStruct.set(i.category_id as string, list);
    }
  }

  const fabrics: SampleOrderSeed["fabrics"] = bySno(r.fabrics).map((f) => {
    const match = matchFabricItem(
      f.fabric_id ? (candidatesByStruct.get(f.fabric_id) ?? []) : [],
      bySno(f.yarns).map((y) => ({
        item_id: y.item_id,
        name: (y.yarn_name ?? "").trim() || (y.item_id ? (yarnName.get(y.item_id) ?? "") : ""),
        mix_pct: numOrNull(y.mix_pct),
      })),
    );
    const weighed = new Set(
      (r.weights ?? [])
        .filter((w) => w.fabric_line_id === f.id)
        .map((w) => numOrNull(w.gsm))
        .filter((g): g is number => g != null && g > 0),
    );
    const gsm =
      weighed.size === 1 ? [...weighed][0] : weighed.size === 0 && f.fabric_id ? (entryGsm.get(f.fabric_id) ?? null) : null;
    return {
      fabric_id: f.fabric_id,
      fabric_name: (one(f.structure)?.name ?? "").trim() || null,
      quality: (f.quality ?? "").trim() || null,
      /* Sample Entry's own composition for this structure (0726, the same
         master) wins; else the master whose name is the typed Quality. */
      composition_id: (f.fabric_id ? entryComp.get(f.fabric_id) : undefined) ?? compByName.get(norm(f.quality)) ?? null,
      gsm,
      item_id: match.item_id,
      item_candidates: match.candidates,
      processes: bySno(f.processes)
        .map((p) => (p.process_name ?? "").trim() || (one(p.process)?.name ?? "").trim())
        .filter(Boolean),
    };
  });

  // ---- trims -----------------------------------------------------------------
  const trims: SampleOrderSeed["trims"] = bySno(r.trims)
    .filter((t) => t.item_id || (t.description ?? "").trim())
    .map((t) => ({
      item_id: t.item_id,
      description: (t.description ?? "").trim() || null,
      /* The shared rule (trims.ts, lead decision 2026-11-16). A Direct trim has
         no consumption the costing can vouch for (its qty box is hidden), so
         consumption and unit rate are null there and the flat ₹/pc travels as
         `cost_per_piece`. No order consumption exists yet at seed time. */
      consumption: sampleTrimConsumption(t),
      rate: sampleTrimUnitRate(t, null),
      cost_per_piece: sampleTrimCostPerPiece(t),
    }));

  // ---- coordinates: Sample Entry's, else the costing's pieces ---------------
  const coordinates: string[] = [];
  const pushCoord = (id: string | null) => {
    if (id && !coordinates.includes(id)) coordinates.push(id);
  };
  for (const c of bySno(style?.coordinates)) pushCoord(c.coordinate_id);
  if (!coordinates.length) for (const p of bySno(r.pieces)) pushCoord(p.coordinate_id);

  // ---- components: what the costing WEIGHED, one per (coordinate, part, fabric)
  /* A weight line names its piece (-> the piece's coordinate), the parts it
     weighs together (0699 `component_ids`, else the one `component_id`) and the
     fabric line (-> that line's structure). All three are the masters the
     order's Components grid uses (items GAR, components, categories). */
  const coordOfPiece = new Map((r.pieces ?? []).map((p) => [p.id, p.coordinate_id]));
  const structOfFabric = new Map((r.fabrics ?? []).map((f) => [f.id, f.fabric_id]));
  const components: SampleOrderSeed["style"]["components"] = [];
  const seenComp = new Set<string>();
  for (const w of bySno(r.weights)) {
    const coordinate_id = (w.piece_id && coordOfPiece.get(w.piece_id)) || null;
    const structure_id = (w.fabric_line_id && structOfFabric.get(w.fabric_line_id)) || null;
    const parts = w.component_ids?.length ? w.component_ids : w.component_id ? [w.component_id] : [];
    for (const component_id of parts) {
      const k = `${coordinate_id}|${component_id}|${structure_id}`;
      if (seenComp.has(k)) continue;
      seenComp.add(k);
      components.push({ coordinate_id, component_id, structure_id });
    }
  }

  // ---- garment processes: Sample Entry > Combos > Embellishments (0722) -----
  /* The SAME row shape Order Entry's Style > Process holds (both screens use
     StyleProcessRow), so they carry over as they are. The costing's own
     embellishment lines were seeded from these and add only a rate. */
  let processes: SampleOrderSeed["style"]["processes"] = [];
  if (r.style_id) {
    try {
      const byStyle = await listSampleStyleProcesses(s, [r.style_id]);
      processes = (byStyle.get(r.style_id) ?? []).map((p) => ({
        kind: p.kind,
        process_id: p.process_id,
        component_id: p.component_id,
        details: (p.details ?? "").trim(),
      }));
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Could not read the sample's processes." };
    }
  }
  /* FALLBACK: the costing's EMBELLISHMENT lines (0692), when Sample Entry
     declared none. They carry no garment/component word, so the process
     master's own flags decide it — a process offered for components only is a
     Component Process (panel left for the operator), anything else Garment. CMT
     lines are sewing operations, not Style > Process rows, and stay out. */
  if (!processes.length) {
    const seen = new Set<string>();
    for (const p of bySno(r.pieces)) {
      for (const l of bySno(p.lines)) {
        if (l.kind !== "embellishment" || !l.process_id || seen.has(l.process_id)) continue;
        seen.add(l.process_id);
        const m = one(l.process);
        processes.push({
          kind: m?.for_components && !m?.for_garments ? "component" : "garment",
          process_id: l.process_id,
          component_id: null,
          details: "",
        });
      }
    }
  }

  const opp = one(r.opp);
  const season = one(opp?.season ?? null);

  return {
    ok: true,
    data: {
      cost_sheet_id: r.id,
      smp_no: opp?.code ?? null,
      header: {
        customer_id: opp?.customer_id ?? null,
        merchandiser_id: opp?.merchandiser_id ?? null,
        season_name: (season?.season_name ?? "").trim() || null,
        season_code: (season?.season ?? "").trim() || null,
        season_year: opp?.season_year ?? null,
      },
      style: {
        style_name: styleName,
        description: (style?.description ?? "").trim() || null,
        article_no: (style?.article_no ?? "").trim() || null,
        /* The BUYER's expected order quantity on the sample style — never
           `sample_qty`, which is the sample pieces made. Null when not stated. */
        po_qty: (() => {
          const q = numOrNull(style?.order_qty);
          return q != null && q > 0 ? q : null;
        })(),
        image_url: (style?.image_url ?? "").trim() || null,
        unit_kind: style?.unit_kind === "piece" || style?.unit_kind === "set" ? style.unit_kind : null,
        coordinates,
        components,
        processes,
        combos: [...new Set(bySno(style?.combos).map((c) => (c.combo ?? "").trim()).filter(Boolean))],
        files: bySno(style?.files).map((f) => ({
          // Sample Entry stores a buyer tech pack as `tech_pack`; the order's slot is `order_sheet`.
          doc_kind: f.doc_kind === "sketch" ? ("sketch" as const) : f.doc_kind === "tech_pack" ? ("order_sheet" as const) : null,
          file_name: f.file_name,
          storage_path: f.storage_path,
          mime_type: f.mime_type ?? "",
          size_bytes: Number(f.size_bytes) || 0,
          is_primary: !!f.is_primary,
          print_on_report: !!f.print_on_report,
        })),
        /* THE SAMPLE'S OWN CATEGORY FIRST (0951, client 2026-12-01); the
           same-named Style master's only for a sample entered before Sample
           Entry had the field. */
        style_category_id: style?.style_category_id ?? gs?.style_category_id ?? null,
        style_category_name: style?.style_category_id
          ? ((one(style.scat)?.name ?? "").trim() || null)
          : gs?.style_category_id
            ? ((one(gs.category)?.name ?? "").trim() || null)
            : null,
        sizes,
        fob_price: numOrNull(r.target_fob),
        currency_code: r.currency_code,
      },
      fabrics,
      trims,
    },
  };
}

/**
 * THE SAMPLE'S FILES, COPIED INTO THE ORDER'S BUCKET.
 *
 * Sample Entry keeps its files in the private `sample-docs` bucket
 * (`sample_style_files`, 0686); the order reads `garment-order-docs`
 * (`garment_order_amendment_files`). A path only means something inside its own
 * bucket, so a LINK would point the order at an object it cannot open. The
 * object is COPIED server side (Storage `copy` with `destinationBucket`; no
 * bytes pass through here) into the order's upload folder, where
 * `FileAttachments` puts an upload. Runs as the operator: Storage needs read on
 * the source and insert on the destination, as an upload does.
 *
 * Like an upload, the copy exists from now on; the ROW is written by the
 * order's Save. A file whose copy fails is reported, never silently skipped.
 */
/** One copied file, ready to drop into the order line's Files as an upload would. */
type CopiedSampleFile = {
  doc_kind: "sketch" | "order_sheet" | null;
  file_name: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  is_primary: boolean;
  print_on_report: boolean;
};

export async function copySampleFilesToOrder(
  costSheetId: string,
  folder: string,
): Promise<
  | { ok: true; paths: Record<string, string>; files: CopiedSampleFile[]; failed: string[] }
  | { ok: false; error: string }
> {
  /* THE SERVER DECIDES WHICH FILES — never a path list from the browser (lead
     2026-11-16). This runs with the SERVICE ROLE, because `sample-docs` reads
     are `sales:view`-only and a merchandiser holding just `orders:*` must
     still get the sample's files. A privileged copy that took paths from the
     client would copy ANY object in the bucket into an order, so the list is
     derived here: the sheet must be an approved sample costing (0851's rule),
     and only ITS style's `sample_style_files` are copied. Sample objects are
     read, never modified. */
  if (!(await can("orders", "edit")) && !(await can("orders", "create"))) return { ok: false, error: "Forbidden" };
  const dir = folder.trim().replace(/^[/]+|[/]+$/g, "");
  if (!dir || dir.includes("..")) return { ok: false, error: "No upload folder for this order yet." };

  const admin = createAdminClient();
  const { data: sheet, error: sErr } = await admin
    .from("cost_sheets")
    .select("style_id, costing_type, status, approved_at")
    .eq("id", costSheetId)
    .maybeSingle();
  if (sErr) return { ok: false, error: `Could not read the sample costing: ${sErr.message}` };
  const approved =
    sheet?.costing_type === "sample" &&
    (sheet.status === "approved" || (sheet.status === "superseded" && sheet.approved_at != null));
  if (!sheet?.style_id || !approved) return { ok: false, error: "That costing is not a buyer-approved sample." };

  const { data: files, error: fErr } = await admin
    .from("sample_style_files")
    .select("sno, doc_kind, file_name, storage_path, mime_type, size_bytes, is_primary, print_on_report")
    .eq("style_id", sheet.style_id)
    .order("sno");
  if (fErr) return { ok: false, error: `Could not read the sample's files: ${fErr.message}` };

  const paths: Record<string, string> = {};
  /* DESCRIPTORS COME FROM HERE, not from the seed: the seed reads
     `sample_style_files` as the operator, and a merchandiser without Sales
     access reads none — the files must still arrive. */
  const copied: CopiedSampleFile[] = [];
  const failed: string[] = [];
  for (const f of (files ?? []) as {
    doc_kind: string | null;
    file_name: string;
    storage_path: string;
    mime_type: string | null;
    size_bytes: number | string | null;
    is_primary: boolean | null;
    print_on_report: boolean | null;
  }[]) {
    const ext = f.file_name.includes(".") ? f.file_name.split(".").pop() : "bin";
    const to = `${dir}/${crypto.randomUUID()}.${ext}`;
    const { error } = await admin.storage
      .from("sample-docs")
      .copy(f.storage_path, to, { destinationBucket: "garment-order-docs" });
    if (error) {
      failed.push(`${f.file_name} (${error.message})`);
      continue;
    }
    paths[f.storage_path] = to;
    copied.push({
      // Sample Entry stores a buyer tech pack as `tech_pack`; the order's slot is `order_sheet`.
      doc_kind: f.doc_kind === "sketch" ? "sketch" : f.doc_kind === "tech_pack" ? "order_sheet" : null,
      file_name: f.file_name,
      storage_path: to,
      mime_type: f.mime_type ?? "",
      size_bytes: Number(f.size_bytes) || 0,
      is_primary: !!f.is_primary,
      print_on_report: !!f.print_on_report,
    });
  }
  return { ok: true, paths, files: copied, failed };
}
