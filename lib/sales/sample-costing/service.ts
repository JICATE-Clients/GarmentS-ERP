import "server-only";
import type { AttachmentRow } from "@/components/ui/file-attachments";
import { createClient } from "@/lib/supabase/server";
import { listCurrencies } from "@/lib/masters/service";
import { sortBySize } from "@/lib/masters/size-order";
import { withCreators } from "@/lib/created-by";
import type { Currency } from "@/lib/masters/types";
import type { Deactivatable } from "@/lib/masters/inactive";
import type { CmtStage } from "@/lib/masters/cmt-process-types";
import { quoteKey } from "./calc";
import { letterheadLogoOf, registeredAddressOf } from "@/lib/orders/fabric-bom/letterhead";
import type { DocLetterhead } from "@/lib/orders/gos/letterhead";
import { rateMemoryKey } from "./types";
import { listSampleStyleProcesses } from "@/lib/sales/sample-entry/style-processes";
import type { RevisionSource } from "./revision-history";
import type { ApprovalFacts } from "./approval-line";
import type { CostingListRow, CostingRecord, CostingStatus, ExtraChargeDraft, FabricDraft, PieceDraft, TrimDraft, WeightDraft } from "./types";
import { coverOf, isImageFile } from "@/lib/orders/amendments/style-gallery";

/**
 * Sample Costing — option lists, the list, one record (0688 / 0689).
 *
 * Option lists SELECT the switched-off flag and filter nothing in SQL
 * (AGENTS.md "Disabled rows"): a fabric or process a saved sheet already holds
 * must still resolve. A failed option query THROWS — an empty Fabric list
 * reads as "no fabrics set up yet", which nobody reports.
 */

export type PickerRow = { id: string; code: string | null; name: string } & Deactivatable;
/** A garment charge the costing can pick: an Embellishment from the Process
 *  master (0691), or — since 0735 — a CMT operation from its own CMT Process
 *  master, carrying the stage the costing narrows its operation picker by. Both
 *  carry the standard rate a blank line's rate is pre-filled from. */
export type GarmentProcessRow = PickerRow & { garment_kind: "cmt" | "embellishment"; cmt_stage: CmtStage | null; standard_rate: number | null };

/** A style line of a sample enquiry, as the header offers it. */
export type CostingStyleOption = {
  id: string;
  opportunity_id: string;
  sample_no: string | null;
  name: string;
  description: string | null;
  unit_kind: string | null;
  /** The coordinates, in order — a SET's pieces (Top, Pants …). */
  coordinates: { id: string | null; name: string }[];
  /** The style's Sample Entry files, as the shared Files control draws them — the
   *  costing's own Files cell edits this list (user 2026-11-27, Order Entry's shape). */
  files: AttachmentRow[];
  /** A signed URL to the style's COVER (Sample Entry ▸ Files: the ★, else the
   *  first sketch, else the first picture — `coverOf`), or null. Screen only. */
  thumb_url: string | null;
  /** A signed URL to the first picture ticked "Print on reports" (0731), or
   *  null — what the Costing sheet and Quotation print. Never a guess: an
   *  unticked style prints the placeholder. */
  report_image_url: string | null;
  /** The sizes the style was ticked with in Sample Entry (`style_sizes`), in
   *  entry order — the only sizes the weights table offers (0693). */
  sizes: string[];
  /** The fabric structures the style is made in, each with its GSM (Sample Entry
   *  ▸ Product Info, 0715), in entry order. A new costing's fabric lines are
   *  seeded from these, so the structure is not picked twice. */
  structures: {
    id: string;
    name: string;
    gsm: string;
    /** 0726: the structure's composition from the Composition master — its
     *  fibres and mixing %, which seed the fabric line's Yarn Mix. Empty when
     *  Sample Entry named none. */
    mix: { name: string; pct: string }[];
  }[];
  /** Sample Entry ▸ Combos ▸ Embellishments (0722), in entry order — one per
   *  (kind, process). A new costing's Embellishment lines are seeded from
   *  these, so the process is not picked twice; the rate is typed here. */
  processes: { id: string; name: string; kind: "garment" | "component" }[];
  /** A sample cost sheet already exists for this style (client spec
   *  2026-10-12 §3) — a NEW sheet does not offer it again. */
  costed: boolean;
};

export type CostingEnquiryOption = {
  id: string;
  code: string | null;
  name: string;
  customer_id: string | null;
  customer_name: string | null;
  season: string | null;
  season_year: number | null;
  is_draft: boolean;
  /** Every style of the entry is costed already — the Sample No picker of a
   *  NEW sheet leaves it out (client spec 2026-10-12 §3). */
  all_costed: boolean;
};

export type SampleCostingFormData = {
  enquiries: CostingEnquiryOption[];
  styles: CostingStyleOption[];
  /** FABRIC STRUCTURES — the FABRIC-class categories (Single Jersey, Fleece,
   *  1X1 Lycra Rib …) the Fabric picker lists (0698, user 2026-10-09). A
   *  structure IS the construction the loss memory keys on, so `category_id`
   *  is the row's own id. */
  fabrics: (PickerRow & { category_id: string | null })[];
  /** YARN-class items — the Yarn Mix picker (0690). */
  yarns: PickerRow[];
  /** Processes flagged for fabric — the Special Processing picker. */
  processes: PickerRow[];
  /** Garment processes classified on the Process master (0691): CMT operations
   *  (Cutting, Stitching, Checking …) and Embellishments (Print, Embroidery, Wash …).
   *  A process with no kind is in neither picker. */
  garmentProcesses: GarmentProcessRow[];
  /** Garment components (Body, Rib, Pocketing …). */
  components: PickerRow[];
  /** SEW + PACK items — the trims picker. */
  trims: PickerRow[];
  currencies: Currency[];
  /** The last APPROVED derivation of each fabric quality (UX plan P2.3). */
  rateMemory: FabricRateMemory[];
  /** Each customer's last APPROVED commercial terms (v2 §3.2.3). */
  customerTerms: CustomerTermsMemory[];
  /** The last approved process loss per fabric construction (v2 §3.2.2). */
  constructionLoss: { category_id: string; loss_pct: string; costing_code: string | null }[];
  /** Latest Quotes / Orders exchange rate per currency, today (v2 §4.1 USD/EUR/GBP). */
  quoteRates: Record<string, number>;
  /** Every active size in the Size master, in size order — what the weights
   *  table's "+ Size" offers (user 2026-10-14; was the style's own sizes only). */
  sizeMaster: string[];
};

/** A customer's terms as last approved — the v2 auto-fill for margin & co. */
export type CustomerTermsMemory = {
  customer_id: string;
  costing_code: string | null;
  currency_code: string | null;
  margin_pct: string;
  overhead_pct: string;
  garment_waste_pct: string;
  discount_pct: string;
};

/**
 * REMEMBERED FABRIC RATES (UX plan P2.3; decision: every approved costing,
 * newest first). One entry per fabric — keyed by the master fabric when the
 * line names one, else by its typed quality in capitals — carrying the whole
 * derivation so "apply" restores yarn mix, rates, processes and loss at once.
 * An OFFER: the screen never fills it in by itself.
 */
export type FabricRateMemory = {
  key: string;
  costing_code: string | null;
  customer_name: string | null;
  approved_at: string | null;
  fabric: Omit<FabricDraft, "key">;
};


async function classIds(codes: string[]): Promise<string[]> {
  const s = await createClient();
  const { data, error } = await s.from("config_lookups").select("id, code").eq("kind", "item_class");
  if (error) throw new Error(`Could not load item classes: ${error.message}`);
  return ((data ?? []) as { id: string; code: string | null }[])
    .filter((c) => codes.includes((c.code ?? "").toUpperCase()))
    .map((c) => c.id);
}

async function itemsOfClasses(codes: string[]): Promise<(PickerRow & { category_id: string | null })[]> {
  const ids = await classIds(codes);
  if (!ids.length) return [];
  const s = await createClient();
  const { data, error } = await s.from("items").select("id, code, name, is_active, category_id").in("item_class_id", ids).order("name");
  if (error) throw new Error(`Could not load ${codes.join("/")} items: ${error.message}`);
  return (data ?? []) as (PickerRow & { category_id: string | null })[];
}

/** 0726: a structure's composition, embedded through its one FK. */
type CompositionEmbed = { lines: { sno: number; description: string | null; mixing_pct: number | string | null }[] | null };
type EnquiryDb = {
  id: string;
  code: string | null;
  customer_id: string | null;
  title: string | null;
  season: string | null;
  season_year: number | null;
  is_draft: boolean | null;
  customer: { name: string | null } | { name: string | null }[] | null;
  styles:
    | {
        id: string;
        sno: number | null;
        sample_no: string | null;
        name: string | null;
        description: string | null;
        unit_kind: string | null;
        coordinates: { sno: number; coordinate_id: string | null; item: { name: string | null } | { name: string | null }[] | null }[] | null;
        files: { sno: number; storage_path: string; mime_type: string | null; doc_kind: string | null; is_primary: boolean | null; print_on_report: boolean | null; file_name: string | null; size_bytes: number | null }[] | null;
        sizes: { sno: number; garment_size: string | null }[] | null;
        structures: {
          sno: number;
          structure_id: string;
          gsm: number | null;
          structure: { name: string | null } | { name: string | null }[] | null;
          composition: CompositionEmbed | CompositionEmbed[] | null;
        }[] | null;
      }[]
    | null;
};

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

/**
 * Every sample enquiry and its style lines, with each style's first image
 * signed in ONE storage call (the bucket is private, 0686).
 */
async function getEnquiries(): Promise<{ enquiries: CostingEnquiryOption[]; styles: CostingStyleOption[] }> {
  const s = await createClient();
  const [{ data, error }, sheets, processRows] = await Promise.all([
    s
      .from("opportunities")
      .select(
        "id, code, customer_id, title, season, season_year, is_draft, customer:customers!customer_id(name), " +
          "styles(id, sno, sample_no, name, description, unit_kind, " +
          "coordinates:sample_style_coordinates(sno, coordinate_id, item:items!coordinate_id(name)), " +
          "files:sample_style_files(sno, storage_path, mime_type, doc_kind, is_primary, print_on_report, file_name, size_bytes), " +
          "sizes:style_sizes(sno, garment_size), " +
          "structures:sample_style_fabric_structures(sno, structure_id, gsm, structure:categories!structure_id(name), " +
          "composition:compositions(lines:composition_lines(sno, description, mixing_pct))))",
      )
      .order("created_at", { ascending: true }),
    // WHAT IS ALREADY COSTED (client spec 2026-10-12 §3) — the same reading as
    // `listSamplesAwaitingCosting`: a sheet naming a style costs that style; a
    // sheet with no style costs the whole entry. A failed read throws: an
    // empty answer would offer every costed sample again.
    s.from("cost_sheets").select("opportunity_id, style_id").eq("costing_type", "sample"),
    listSampleStyleProcesses(s),
  ]);
  if (error) throw new Error(`Could not load sample enquiries: ${error.message}`);
  if (sheets.error) throw new Error(`Could not load sample costings: ${sheets.error.message}`);
  const rows = (data ?? []) as unknown as EnquiryDb[];
  const costedStyle = new Set<string>();
  const costedEntry = new Set<string>();
  for (const c of (sheets.data ?? []) as { opportunity_id: string | null; style_id: string | null }[]) {
    if (c.style_id) costedStyle.add(c.style_id);
    else if (c.opportunity_id) costedEntry.add(c.opportunity_id);
  }
  const isCosted = (oppId: string, styleId: string) => costedEntry.has(oppId) || costedStyle.has(styleId);

  const imagePath = new Map<string, string>();
  const reportPath = new Map<string, string>();
  for (const r of rows) {
    for (const st of r.styles ?? []) {
      const files = [...(st.files ?? [])].sort((a, b) => a.sno - b.sno);
      const cover = coverOf(files);
      if (cover) imagePath.set(st.id, cover.storage_path);
      const printed = files.find((f) => f.print_on_report && isImageFile(f));
      if (printed) reportPath.set(st.id, printed.storage_path);
    }
  }
  const signed = new Map<string, string>();
  if (imagePath.size || reportPath.size) {
    const paths = [...new Set([...imagePath.values(), ...reportPath.values()])];
    // A thumbnail that will not sign is a missing picture, never a failed page.
    const { data: urls } = await s.storage.from("sample-docs").createSignedUrls(paths, 60 * 60);
    for (const u of urls ?? []) if (u.path && u.signedUrl) signed.set(u.path, u.signedUrl);
  }

  const enquiries: CostingEnquiryOption[] = rows.map((r) => {
    const cust = one(r.customer)?.name ?? r.title ?? null;
    return {
      id: r.id,
      code: r.code,
      // The picker shows the NAME; the enquiry's name is its number + customer.
      name: [r.code, cust].filter(Boolean).join(" · ") || r.id.slice(0, 8),
      customer_id: r.customer_id,
      customer_name: cust,
      season: r.season,
      season_year: r.season_year,
      is_draft: !!r.is_draft,
      // An entry with no style yet has nothing costed — it stays offered.
      all_costed: costedEntry.has(r.id) || ((r.styles ?? []).length > 0 && (r.styles ?? []).every((st) => costedStyle.has(st.id))),
    };
  });
  const styles: CostingStyleOption[] = rows.flatMap((r) =>
    [...(r.styles ?? [])]
      .sort((a, b) => (a.sno ?? 0) - (b.sno ?? 0))
      .map((st) => ({
        id: st.id,
        opportunity_id: r.id,
        sample_no: st.sample_no,
        name: st.name ?? "",
        description: st.description,
        unit_kind: st.unit_kind,
        coordinates: [...(st.coordinates ?? [])]
          .sort((a, b) => a.sno - b.sno)
          .map((c) => ({ id: c.coordinate_id, name: one(c.item)?.name ?? "" }))
          .filter((c) => c.name),
        files: [...(st.files ?? [])]
          .sort((a, b) => a.sno - b.sno)
          .map((f, i) => ({
            key: `${st.id}:${i}`,
            // Stored `tech_pack` shows in the control's `order_sheet` slot (Sample Entry's mapping).
            doc_kind: f.doc_kind === "sketch" ? "sketch" : f.doc_kind === "tech_pack" ? "order_sheet" : "",
            file_name: f.file_name ?? "",
            storage_path: f.storage_path,
            mime_type: f.mime_type ?? "",
            size_bytes: Number(f.size_bytes) || 0,
            style_ref_no: null,
            is_primary: !!f.is_primary,
            print_on_report: !!f.print_on_report,
          })),
        thumb_url: imagePath.has(st.id) ? (signed.get(imagePath.get(st.id)!) ?? null) : null,
        report_image_url: reportPath.has(st.id) ? (signed.get(reportPath.get(st.id)!) ?? null) : null,
        sizes: [...(st.sizes ?? [])]
          .sort((a, b) => a.sno - b.sno)
          .map((z) => (z.garment_size ?? "").trim())
          .filter(Boolean),
        structures: [...(st.structures ?? [])]
          .sort((a, b) => a.sno - b.sno)
          .map((x) => ({
            id: x.structure_id,
            name: one(x.structure)?.name ?? "",
            gsm: x.gsm == null ? "" : String(x.gsm),
            mix: [...(one(x.composition)?.lines ?? [])]
              .sort((a, b) => a.sno - b.sno)
              .filter((l) => (l.description ?? "").trim())
              .map((l) => ({ name: (l.description ?? "").trim(), pct: l.mixing_pct == null ? "" : String(l.mixing_pct) })),
          }))
          .filter((x) => x.name),
        // The same process on two panels (a print front AND back) is ONE
        // embellishment line on the costing — its rate covers both.
        processes: [...(processRows.get(st.id) ?? [])]
          .sort((a, b) => a.sno - b.sno)
          .filter((x, i, all) => all.findIndex((y) => y.kind === x.kind && y.process_id === x.process_id) === i)
          .map((x) => ({ id: x.process_id, name: x.name, kind: x.kind })),
        costed: isCosted(r.id, st.id),
      })),
  );
  return { enquiries, styles };
}

/**
 * The fabric STRUCTURES (0698): a costing prices a construction before the
 * cloth exists, so the Fabric field offers FABRIC-class categories, not the
 * finished fabric items of Materials. Same table Fabric BOM's Structure reads.
 */
async function getFabricStructures(): Promise<(PickerRow & { category_id: string | null })[]> {
  const ids = await classIds(["FABRIC"]);
  if (!ids.length) return [];
  const s = await createClient();
  const { data, error } = await s.from("categories").select("id, name, inactive").in("item_class_id", ids).order("name");
  if (error) throw new Error(`Could not load fabric structures: ${error.message}`);
  return ((data ?? []) as { id: string; name: string; inactive: boolean | null }[]).map((c) => ({
    id: c.id,
    code: null,
    name: c.name,
    inactive: c.inactive,
    category_id: c.id,
  }));
}

async function getProcesses(): Promise<PickerRow[]> {
  const s = await createClient();
  const { data, error } = await s.from("processes").select("id, name, inactive, for_fabric").order("name");
  if (error) throw new Error(`Could not load processes: ${error.message}`);
  // Fabric processes only; a held non-fabric one still resolves via the screen.
  return ((data ?? []) as { id: string; name: string; inactive: boolean | null; for_fabric: boolean | null }[])
    .filter((p) => p.for_fabric !== false)
    .map((p) => ({ id: p.id, code: null, name: p.name, inactive: p.inactive }));
}

async function getGarmentProcesses(): Promise<GarmentProcessRow[]> {
  const s = await createClient();
  // Two masters since 0735: Embellishments on the Process master, CMT operations
  // on the CMT Process master. One list for the pickers, told apart by kind.
  // BOTH EMBELLISHMENT CATEGORIES (client 2026-10-22, screenshot 140224): the Garment
  // processes picker lists every Component Process (`for_components`, on a cut panel) AND
  // every Garment Process (`for_garments`, on the stitched garment) — the same two flags
  // Sample Entry ▸ Combos ▸ Embellishments narrows by (0722) — beside the processes 0691
  // tagged `garment_kind = 'embellishment'`. Before, only that tag counted, so 4 of the 16
  // processes the master classifies were offered, and a line seeded from Sample Entry
  // (BIT PRINTING) named a process its own picker could not show. A process 0691 tagged
  // CMT stays out: CMT operations have their own picker and master (0735).
  // Inactive rows are SELECTED, not filtered (AGENTS.md "Disabled rows"): the picker hides
  // them, and the one a line already holds still resolves.
  const [emb, cmt] = await Promise.all([
    s
      .from("processes")
      .select("id, name, inactive, garment_kind, standard_rate")
      .or("garment_kind.eq.embellishment,and(garment_kind.is.null,for_components.eq.true),and(garment_kind.is.null,for_garments.eq.true)")
      .order("name"),
    s.from("cmt_processes").select("id, name, inactive, cmt_stage, standard_rate").order("name"),
  ]);
  if (emb.error) throw new Error(`Could not load embellishment processes: ${emb.error.message}`);
  if (cmt.error) throw new Error(`Could not load CMT processes: ${cmt.error.message}`);
  type Row = { id: string; name: string; inactive: boolean | null; standard_rate: number | string | null };
  const rate = (v: number | string | null) => (v == null ? null : Number(v));
  return [
    ...((cmt.data ?? []) as (Row & { cmt_stage: CmtStage })[]).map((p) => ({
      id: p.id,
      code: null,
      name: p.name,
      inactive: p.inactive,
      garment_kind: "cmt" as const,
      cmt_stage: p.cmt_stage,
      standard_rate: rate(p.standard_rate),
    })),
    ...((emb.data ?? []) as Row[]).map((p) => ({
      id: p.id,
      code: null,
      name: p.name,
      inactive: p.inactive,
      garment_kind: "embellishment" as const,
      cmt_stage: null,
      standard_rate: rate(p.standard_rate),
    })),
  ];
}

async function getComponents(): Promise<PickerRow[]> {
  const s = await createClient();
  const { data, error } = await s.from("components").select("id, code:short_name, name:description, inactive").order("description");
  if (error) throw new Error(`Could not load components: ${error.message}`);
  return ((data ?? []) as (PickerRow & { name: string | null })[]).map((r) => ({ ...r, name: r.name ?? r.code ?? "" }));
}

/** THE SIZE MASTER — the same `config_lookups` kind 'size' list Order Entry's
 *  Sizes field draws, switched-off rows left out, in the app's one size order
 *  (`sortBySize`: XS → S → M → L, then numbers…). User 2026-10-14. */
async function getSizeMaster(): Promise<string[]> {
  const s = await createClient();
  const { data, error } = await s.from("config_lookups").select("name, is_active").eq("kind", "size");
  if (error) throw new Error(`Could not load sizes: ${error.message}`);
  const names = ((data ?? []) as { name: string | null; is_active: boolean | null }[])
    .filter((r) => r.is_active !== false && (r.name ?? "").trim())
    .map((r) => (r.name as string).trim());
  return sortBySize([...new Set(names)], (n) => n);
}

export async function getSampleCostingFormData(): Promise<SampleCostingFormData> {
  const [{ enquiries, styles }, fabrics, yarns, processes, garmentProcesses, components, trims, currencies, memory, quoteRates, sizeMaster] = await Promise.all([
    getEnquiries(),
    getFabricStructures(),
    itemsOfClasses(["YARN"]),
    getProcesses(),
    getGarmentProcesses(),
    getComponents(),
    // Full stored name, category included (user 2026-10-17 reversed the same day's
    // "hide the category name": "previously the trims listed with category name, restore it").
    itemsOfClasses(["SEW", "PACK"]),
    listCurrencies(),
    getCostingMemory(),
    getQuoteRates(),
    getSizeMaster(),
  ]);
  return {
    enquiries,
    styles,
    fabrics,
    yarns,
    processes,
    garmentProcesses,
    components,
    trims,
    currencies,
    rateMemory: memory.rateMemory,
    customerTerms: memory.customerTerms,
    constructionLoss: memory.constructionLoss,
    quoteRates,
    sizeMaster,
  };
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------
type ListDb = {
  id: string;
  code: string | null;
  version: number;
  status: CostingStatus;
  is_draft: boolean | null;
  costing_date: string | null;
  opportunity_id: string;
  style_id: string | null;
  currency_code: string | null;
  computed_fob: number | null;
  target_fob: number | null;
  profit_loss_pct: number | null;
  decision_remark: string | null;
  created_at: string;
  created_by: string | null;
  opp: { code: string | null; title: string | null; customer: { name: string | null } | { name: string | null }[] | null } | null;
  style: { sample_no: string | null; name: string | null; files: ListFileDb[] | null } | null;
};

/** Just enough of a style's files to choose its cover (`coverOf`). */
type ListFileDb = { storage_path: string; mime_type: string | null; doc_kind: string | null; is_primary: boolean | null; file_name: string | null };
const LIST_FILES = "files:sample_style_files(storage_path, mime_type, doc_kind, is_primary, file_name)";

/** The list's thumbnail (client 2026-11-30): the style's ★ picture, else its first sketch, else its first picture. */
function listCover(files: ListFileDb[] | null | undefined): string | null {
  return coverOf((files ?? []).map((f) => ({ ...f, is_primary: !!f.is_primary })))?.storage_path ?? null;
}

/**
 * Every sample costing, oldest first ("Listings in ENTRY order"). Superseded
 * revisions are included — the screen's Revision picker reaches them — and the
 * list itself hides them. A FAILED QUERY IS AN ERROR, NOT AN EMPTY LIST.
 */
export async function listSampleCostings(): Promise<CostingListRow[]> {
  const s = await createClient();
  const { data, error } = await s
    .from("cost_sheets")
    .select(
      "id, code, version, status, is_draft, costing_date, opportunity_id, style_id, currency_code, computed_fob, target_fob, " +
        "profit_loss_pct, decision_remark, created_at, created_by, opp:opportunities!opportunity_id(code, title, customer:customers!customer_id(name)), " +
        "style:styles!style_id(sample_no, name, " + LIST_FILES + ")",
    )
    .eq("costing_type", "sample")
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Could not load sample costings: ${error.message}`);
  const rows = ((data ?? []) as unknown as ListDb[]).map(
    (r): CostingListRow => ({
      id: r.id,
      code: r.code,
      version: r.version,
      status: r.status,
      is_draft: !!r.is_draft,
      costing_date: r.costing_date,
      opportunity_id: r.opportunity_id,
      enquiry_no: r.opp?.code ?? null,
      customer_name: one(r.opp?.customer)?.name ?? r.opp?.title ?? null,
      style_id: r.style_id,
      sample_no: r.style?.sample_no ?? null,
      style_name: r.style?.name ?? null,
      cover_path: listCover(r.style?.files),
      currency_code: r.currency_code,
      computed_fob: r.computed_fob == null ? null : Number(r.computed_fob),
      target_fob: r.target_fob == null ? null : Number(r.target_fob),
      profit_loss_pct: r.profit_loss_pct == null ? null : Number(r.profit_loss_pct),
      decision_remark: r.decision_remark ?? null,
      created_at: r.created_at,
      created_by: r.created_by,
    }),
  );
  return withCreators(rows);
}

/**
 * THE SAMPLES WAITING FOR A COSTING (user 2026-10-12: "created sample entry,
 * why not listing in sample costing?"). The list above is cost sheets, so a
 * sample saved on Sample Entry stayed invisible here until someone costed it
 * from memory. Every saved (non-draft) entry's style with no sample costing of
 * its own comes back as a "Not costed" row. An entry-level costing (one saved
 * with no style) counts for every style of that entry.
 */
export async function listSamplesAwaitingCosting(): Promise<CostingListRow[]> {
  const s = await createClient();
  const [opps, sheets] = await Promise.all([
    s
      .from("opportunities")
      .select("id, code, title, is_draft, created_at, created_by, customer:customers!customer_id(name), styles(id, sno, sample_no, name, " + LIST_FILES + ")")
      .eq("is_draft", false)
      .order("created_at", { ascending: true }),
    s.from("cost_sheets").select("opportunity_id, style_id").eq("costing_type", "sample"),
  ]);
  if (opps.error) throw new Error(`Could not load sample entries: ${opps.error.message}`);
  if (sheets.error) throw new Error(`Could not load sample costings: ${sheets.error.message}`);
  const costedStyle = new Set<string>();
  const costedEntry = new Set<string>();
  for (const c of (sheets.data ?? []) as { opportunity_id: string | null; style_id: string | null }[]) {
    if (c.style_id) costedStyle.add(c.style_id);
    else if (c.opportunity_id) costedEntry.add(c.opportunity_id);
  }
  type OppDb = {
    id: string;
    code: string | null;
    title: string | null;
    created_at: string;
    created_by: string | null;
    customer: { name: string | null } | { name: string | null }[] | null;
    styles: { id: string; sno: number | null; sample_no: string | null; name: string | null; files: ListFileDb[] | null }[] | null;
  };
  const rows: CostingListRow[] = ((opps.data ?? []) as unknown as OppDb[]).flatMap((o) =>
    costedEntry.has(o.id)
      ? []
      : [...(o.styles ?? [])]
          .sort((a, b) => (a.sno ?? 0) - (b.sno ?? 0))
          .filter((st) => !costedStyle.has(st.id))
          .map(
            (st): CostingListRow => ({
              id: `await:${st.id}`,
              code: null,
              version: 1,
              status: "draft",
              is_draft: false,
              costing_date: null,
              opportunity_id: o.id,
              enquiry_no: o.code,
              customer_name: one(o.customer)?.name ?? o.title ?? null,
              style_id: st.id,
              sample_no: st.sample_no,
              style_name: st.name,
              cover_path: listCover(st.files),
              currency_code: null,
              computed_fob: null,
              target_fob: null,
              profit_loss_pct: null,
              // The ENTRY's creation — who raised the sample and when.
              created_at: o.created_at,
              created_by: o.created_by,
              awaiting: true,
            }),
          ),
  );
  return withCreators(rows);
}

// ---------------------------------------------------------------------------
// One record
// ---------------------------------------------------------------------------
type Num = number | string | null;
const str = (v: Num | undefined) => (v == null ? "" : String(Number(v)));
type RecordDb = Record<string, unknown> & {
  id: string;
  code: string | null;
  version: number;
  status: CostingStatus;
  is_draft: boolean | null;
  parent_cost_sheet_id: string | null;
  decision_remark: string | null;
  pieces:
    | (Record<string, Num> & {
        id: string;
        sno: number;
        piece_name: string;
        coordinate_id: string | null;
        cmt_direct: boolean | null;
        lines: { sno: number; kind: "cmt" | "embellishment"; process_id: string | null; cmt_process_id: string | null; process_name: string | null; rate: Num }[] | null;
      })[]
    | null;
  fabrics:
    | (Record<string, Num> & {
        id: string;
        sno: number;
        fabric_id: string | null;
        quality: string | null;
        is_direct: boolean;
        processes: { sno: number; process_id: string | null; process_name: string | null; rate: Num }[] | null;
        yarns: { sno: number; item_id: string | null; yarn_name: string | null; mix_pct: Num; rate: Num }[] | null;
      })[]
    | null;
  weights:
    | (Record<string, Num> & {
        sno: number;
        piece_id: string;
        fabric_line_id: string | null;
        component_id: string | null;
        component_ids: string[] | null;
        size_name: string | null;
        /** Saved before 0693: the Size Group it was keyed by, read for its NAME only. */
        group: { size_group_name: string | null } | null;
      })[]
    | null;
  trims: (Record<string, Num> & { sno: number; piece_id: string; item_id: string | null; description: string | null; is_direct: boolean | null })[] | null;
  quotes: { piece_id: string; size_name: string | null; group: { size_group_name: string | null } | null; quoted_price: Num }[] | null;
};

const bySno = <T extends { sno: number }>(xs: T[] | null | undefined) => [...(xs ?? [])].sort((a, b) => a.sno - b.sno);

export async function getSampleCostingRecord(id: string): Promise<CostingRecord | null> {
  return (await getSampleCostingRecordsByIds([id]))[0] ?? null;
}

/**
 * MANY COSTINGS IN ONE READ — the MD approval queue compares every budget on it
 * against the sample it was quoted from (`lib/orders/sample-link/baseline.ts`),
 * and a query per card is ~260 ms per card. `getSampleCostingRecord` is this
 * with one id, so the two cannot drift; the select stays a literal at the
 * `.from()` call for `check:embeds`. Rows come back in no particular order.
 */
export async function getSampleCostingRecordsByIds(ids: readonly string[]): Promise<CostingRecord[]> {
  const list = [...new Set(ids.filter(Boolean))];
  if (list.length === 0) return [];
  const s = await createClient();
  const { data, error } = await s
    .from("cost_sheets")
    .select(
      "id, code, version, status, is_draft, parent_cost_sheet_id, decision_remark, opportunity_id, style_id, costing_date, " +
        "currency_code, exchange_rate, margin_pct, garment_waste_pct, overhead_pct, discount_pct, ship_mode, costing_mode, freight_per_pc, insurance_per_pc, buyer_target_price, commission_pct, notes, extra_charges, " +
        "pieces:sample_costing_pieces(*, lines:sample_costing_piece_processes(sno, kind, process_id, cmt_process_id, process_name, rate)), " +
        "fabrics:sample_costing_fabrics(*, processes:sample_costing_fabric_processes(sno, process_id, process_name, rate), " +
        "yarns:sample_costing_fabric_yarns(sno, item_id, yarn_name, mix_pct, rate)), " +
        "weights:sample_costing_component_weights(*, group:size_groups!size_group_id(size_group_name)), trims:sample_costing_trims(*), " +
        "quotes:sample_costing_quotes(piece_id, size_name, quoted_price, group:size_groups!size_group_id(size_group_name))",
    )
    .in("id", list);
  if (error) throw new Error(`Could not load the costing: ${error.message}`);
  return ((data ?? []) as unknown as RecordDb[]).map(costingRecordOfRow);
}

function costingRecordOfRow(r: RecordDb): CostingRecord {
  const g = (k: string) => (r[k] == null ? "" : String(r[k]));
  const gnum = (k: string) => (r[k] == null ? "" : String(Number(r[k])));

  // Keys are the stored ids, so a child's piece / fabric link survives the trip.
  const pieces: PieceDraft[] = bySno(r.pieces).map((p) => ({
    key: p.id,
    piece_name: p.piece_name,
    coordinate_id: p.coordinate_id,
    cmt: str(p.cmt),
    cmt_direct: p.cmt_direct !== false,
    lines: bySno(p.lines).map((l, i) => ({
      key: `${p.id}-l${i}`,
      kind: l.kind,
      // A CMT line's operation is on the CMT Process master (0735); the draft
      // keeps one `process_id` for both kinds, and the save trigger routes it back.
      process_id: l.kind === "cmt" ? l.cmt_process_id : l.process_id,
      process_name: l.process_name ?? "",
      rate: str(l.rate),
    })),
    testing_cost: str(p.testing_cost),
    bank_cost: str(p.bank_cost),
    sample_cost: str(p.sample_cost),
  }));
  const fabrics: FabricDraft[] = bySno(r.fabrics).map((f) => ({
    key: f.id,
    fabric_id: f.fabric_id,
    quality: f.quality ?? "",
    yarn_rate: str(f.yarn_rate),
    yarns: bySno(f.yarns).map((y, i) => ({
      key: `${f.id}-y${i}`,
      item_id: y.item_id,
      yarn_name: y.yarn_name ?? "",
      mix_pct: str(y.mix_pct),
      rate: str(y.rate),
    })),
    knitting_rate: str(f.knitting_rate),
    dyeing_rate: str(f.dyeing_rate),
    finishing_rate: str(f.finishing_rate),
    process_loss_pct: str(f.process_loss_pct),
    is_direct: !!f.is_direct,
    direct_rate: str(f.direct_rate),
    processes: bySno(f.processes).map((p, i) => ({
      key: `${f.id}-p${i}`,
      process_id: p.process_id,
      process_name: p.process_name ?? "",
      rate: str(p.rate),
    })),
  }));
  const weights: WeightDraft[] = bySno(r.weights).map((w, i) => ({
    key: `w${i}`,
    piece_key: w.piece_id,
    fabric_key: w.fabric_line_id,
    component_ids: w.component_ids?.length ? w.component_ids : w.component_id ? [w.component_id] : [],
    size_name: w.size_name ?? w.group?.size_group_name?.trim() ?? null,
    weight_g: str(w.weight_g),
    length_cm: str(w.length_cm),
    width_cm: str(w.width_cm),
    gsm: str(w.gsm),
    wastage_pct: str(w.wastage_pct),
  }));
  const trims: TrimDraft[] = bySno(r.trims).map((t, i) => ({
    key: `t${i}`,
    piece_key: t.piece_id,
    item_id: t.item_id,
    description: t.description ?? "",
    qty: str(t.qty),
    rate: str(t.rate),
    // 0694. A line saved before it is a Direct rate line.
    is_direct: t.is_direct ?? true,
    pack_price: str(t.pack_price),
    pack_size: str(t.pack_size),
  }));
  // 0695. Keys are positional; an unreadable row is dropped rather than failing the load.
  const extras: ExtraChargeDraft[] = (Array.isArray(r.extra_charges) ? (r.extra_charges as Record<string, unknown>[]) : []).map((x, i) => ({
    key: `x${i}`,
    section: x.section === "price" ? "price" : "overhead",
    name: typeof x.name === "string" ? x.name : "",
    kind: x.kind === "pct" ? "pct" : "flat",
    value: x.value == null ? "" : String(x.value),
    sign: x.sign === "deduct" ? "deduct" : "add",
  }));
  /* ONE QUOTE PER PIECE (client 2026-10-17: sizes live in the Fabric tab only). A sheet
     saved with a quote per size is read as the AVERAGE of that piece's quotes, and when
     they differed the note says what was converted, so a reopened revision shows where
     its price came from. Every sheet live on the day carried one quote per piece. */
  const byPiece = new Map<string, { label: string; price: number }[]>();
  for (const q of r.quotes ?? []) {
    const price = q.quoted_price == null ? null : Number(q.quoted_price);
    if (price == null || !Number.isFinite(price)) continue;
    const label = q.size_name ?? q.group?.size_group_name?.trim() ?? "All sizes";
    byPiece.set(q.piece_id, [...(byPiece.get(q.piece_id) ?? []), { label, price }]);
  }
  const quotes: Record<string, string> = {};
  const converted: string[] = [];
  for (const [pieceId, qs] of byPiece) {
    const avg = Math.round((qs.reduce((t, q) => t + q.price, 0) / qs.length) * 10000) / 10000;
    quotes[quoteKey(pieceId, null)] = String(avg);
    if (new Set(qs.map((q) => q.price)).size > 1) {
      converted.push(`${qs.map((q) => `${q.label} ${q.price.toFixed(2)}`).join(" · ")} → ${avg.toFixed(2)}`);
    }
  }
  const legacyNote = converted.length ? `Converted from legacy size-wise quote: ${converted.join("; ")}` : "";
  const saved = g("notes");
  const notes = legacyNote && !saved.includes(legacyNote) ? [saved, legacyNote].filter(Boolean).join(" · ") : saved;

  return {
    id: r.id,
    code: r.code,
    version: r.version,
    status: r.status,
    is_draft: !!r.is_draft,
    parent_id: r.parent_cost_sheet_id,
    decision_remark: r.decision_remark,
    draft: {
      header: {
        opportunity_id: (r.opportunity_id as string | null) ?? null,
        style_id: (r.style_id as string | null) ?? null,
        costing_date: g("costing_date"),
        currency_code: (r.currency_code as string | null) ?? null,
        exchange_rate: gnum("exchange_rate"),
        margin_pct: gnum("margin_pct"),
        garment_waste_pct: gnum("garment_waste_pct"),
        overhead_pct: gnum("overhead_pct"),
        discount_pct: gnum("discount_pct"),
        ship_mode: g("ship_mode"),
        // 0941: every sheet saved before the column is 'calculated'.
        costing_mode: g("costing_mode") === "direct" ? "direct" : "calculated",
        freight_per_pc: gnum("freight_per_pc"),
        insurance_per_pc: gnum("insurance_per_pc"),
        buyer_target_price: gnum("buyer_target_price"),
        commission_pct: gnum("commission_pct"),
        notes,
      },
      pieces,
      fabrics,
      weights,
      trims,
      quotes,
      extras,
    },
  };
}

// ---------------------------------------------------------------------------
// The quotation's letterhead (spec §5.1) — the order documents' frame, read the
// way `getDocLetterhead` reads it. A sample has no order and no unit, so the
// unit line is the operator's current unit, or nothing.
// ---------------------------------------------------------------------------
export async function getCostingLetterhead(): Promise<DocLetterhead> {
  const s = await createClient();
  const { data } = await s.from("company_profile").select("*").limit(1).maybeSingle();
  const co = (data ?? null) as Record<string, unknown> | null;
  const text = (k: string) => (typeof co?.[k] === "string" ? (co[k] as string) : null);
  return {
    name: text("name") ?? text("company_name"),
    address: registeredAddressOf(co),
    unit: null,
    gstin: text("gstin"),
    logo: letterheadLogoOf(co),
  };
}

// ---------------------------------------------------------------------------
// "Fetch rate" (UI/UX spec §4.5, the currency box's inline button). Not a
// market feed: the business's own QUOTES & ORDERS register on Master Data ▸
// Exchange Rate (0253) — the rate it has agreed to quote at — taking the
// latest entry in effect on the costing date. Null when the register holds no
// line for that currency; the screen says so rather than inventing one.
// ---------------------------------------------------------------------------
export async function getQuoteExchangeRate(
  currency: string,
  onDate: string | null,
): Promise<{ rate: number; entryDate: string | null; effectiveFrom: string | null } | null> {
  const s = await createClient();
  const { data, error } = await s
    .from("exchange_rate_lines")
    .select("ex_rate, entry:exchange_rate_entries!inner(register, entry_date, effective_from)")
    .eq("currency_code", currency)
    .eq("entry.register", "quotes_orders");
  if (error) throw new Error(`Could not read the exchange rate master: ${error.message}`);
  type Row = { ex_rate: number | string; entry: { entry_date: string | null; effective_from: string | null } | null };
  const day = onDate || new Date().toISOString().slice(0, 10);
  const candidates = ((data ?? []) as unknown as Row[])
    .map((r) => ({ rate: Number(r.ex_rate), from: r.entry?.effective_from ?? r.entry?.entry_date ?? null, entryDate: r.entry?.entry_date ?? null }))
    .filter((r) => r.rate > 0 && (!r.from || r.from <= day))
    .sort((a, b) => (b.from ?? "").localeCompare(a.from ?? ""));
  const best = candidates[0];
  return best ? { rate: best.rate, entryDate: best.entryDate, effectiveFrom: best.from } : null;
}

// ---------------------------------------------------------------------------
// Remembered fabric rates (P2.3) — read with the page; a failed read costs the
// offer, never the screen, because nothing on it depends on the memory.
// ---------------------------------------------------------------------------
type MemoryDb = Record<string, unknown> & {
  code: string | null;
  approved_at: string | null;
  opp: { title: string | null; customer_id: string | null; customer: { name: string | null } | { name: string | null }[] | null } | null;
  fabrics:
    | (Record<string, Num> & {
        id: string;
        fabric_id: string | null;
        quality: string | null;
        is_direct: boolean;
        yarns: { sno: number; item_id: string | null; yarn_name: string | null; mix_pct: Num; rate: Num }[] | null;
        processes: { sno: number; process_id: string | null; process_name: string | null; rate: Num }[] | null;
      })[]
    | null;
};

/**
 * ONE READ OF THE APPROVED SHEETS, THREE MEMORIES (newest first, first seen
 * wins): the fabric derivations (P2.3), each customer's terms (v2 §3.2.3) and
 * the process loss per construction (v2 §3.2.2). A failed read costs the
 * auto-fill, never the screen.
 */
async function getCostingMemory(): Promise<{
  rateMemory: FabricRateMemory[];
  customerTerms: CustomerTermsMemory[];
  constructionLoss: { category_id: string; loss_pct: string; costing_code: string | null }[];
}> {
  const empty = { rateMemory: [], customerTerms: [], constructionLoss: [] };
  const s = await createClient();
  const { data, error } = await s
    .from("cost_sheets")
    .select(
      "code, approved_at, currency_code, margin_pct, overhead_pct, garment_waste_pct, discount_pct, " +
        "opp:opportunities!opportunity_id(title, customer_id, customer:customers!customer_id(name)), " +
        "fabrics:sample_costing_fabrics(*, yarns:sample_costing_fabric_yarns(sno, item_id, yarn_name, mix_pct, rate), " +
        "processes:sample_costing_fabric_processes(sno, process_id, process_name, rate))",
    )
    .eq("costing_type", "sample")
    .eq("status", "approved")
    .order("approved_at", { ascending: false })
    .limit(200);
  if (error) return empty;
  const seen = new Map<string, FabricRateMemory>();
  const terms = new Map<string, CustomerTermsMemory>();
  const loss = new Map<string, { category_id: string; loss_pct: string; costing_code: string | null }>();
  for (const sheet of (data ?? []) as unknown as MemoryDb[]) {
    const custId = sheet.opp?.customer_id ?? null;
    if (custId && !terms.has(custId)) {
      const g = (k: string) => (sheet[k] == null ? "" : String(Number(sheet[k])));
      terms.set(custId, {
        customer_id: custId,
        costing_code: sheet.code,
        currency_code: (sheet.currency_code as string | null) ?? null,
        margin_pct: g("margin_pct"),
        overhead_pct: g("overhead_pct"),
        garment_waste_pct: g("garment_waste_pct"),
        discount_pct: g("discount_pct"),
      });
    }
    for (const f of sheet.fabrics ?? []) {
      // fabric_id IS the structure since 0698 — the construction the loss keys on.
      const cat = f.fabric_id;
      if (cat && f.process_loss_pct != null && !loss.has(cat)) {
        loss.set(cat, { category_id: cat, loss_pct: str(f.process_loss_pct), costing_code: sheet.code });
      }
      const key = rateMemoryKey(f.fabric_id, f.quality ?? "");
      if (!key || seen.has(key)) continue;
      seen.set(key, {
        key,
        costing_code: sheet.code,
        customer_name: one(sheet.opp?.customer)?.name ?? sheet.opp?.title ?? null,
        approved_at: sheet.approved_at,
        fabric: {
          fabric_id: f.fabric_id,
          quality: f.quality ?? "",
          yarn_rate: str(f.yarn_rate),
          yarns: bySno(f.yarns).map((y, i) => ({ key: `m${i}`, item_id: y.item_id, yarn_name: y.yarn_name ?? "", mix_pct: str(y.mix_pct), rate: str(y.rate) })),
          knitting_rate: str(f.knitting_rate),
          dyeing_rate: str(f.dyeing_rate),
          finishing_rate: str(f.finishing_rate),
          process_loss_pct: str(f.process_loss_pct),
          is_direct: !!f.is_direct,
          direct_rate: str(f.direct_rate),
          processes: bySno(f.processes).map((p, i) => ({ key: `m${i}`, process_id: p.process_id, process_name: p.process_name ?? "", rate: str(p.rate) })),
        },
      });
    }
  }
  return { rateMemory: [...seen.values()], customerTerms: [...terms.values()], constructionLoss: [...loss.values()] };
}

/** The latest Quotes / Orders rate per currency in effect today (v2 §4.1). */
async function getQuoteRates(): Promise<Record<string, number>> {
  const s = await createClient();
  const { data, error } = await s
    .from("exchange_rate_lines")
    .select("currency_code, ex_rate, entry:exchange_rate_entries!inner(register, entry_date, effective_from)")
    .eq("entry.register", "quotes_orders");
  if (error) return {};
  type Row = { currency_code: string; ex_rate: number | string; entry: { entry_date: string | null; effective_from: string | null } | null };
  const day = new Date().toISOString().slice(0, 10);
  const best = new Map<string, { from: string; rate: number }>();
  for (const r of (data ?? []) as unknown as Row[]) {
    const from = r.entry?.effective_from ?? r.entry?.entry_date ?? "";
    const rate = Number(r.ex_rate);
    if (!(rate > 0) || (from && from > day)) continue;
    const held = best.get(r.currency_code);
    if (!held || from > held.from) best.set(r.currency_code, { from, rate });
  }
  return Object.fromEntries([...best].map(([k, v]) => [k, v.rate]));
}

/**
 * THE OTHER STYLES OF THE SAME SAMPLE, each as its latest costing (user 2026-10-22,
 * screenshot 3667: the quotation "should be ready to adapt multi styles listing").
 * One costing prices one style, so a sample with several styles has several sheets;
 * the quotation lists them all. Per style, the highest revision that is not
 * superseded and not an unsaved draft — the price in force. `style_id` is the
 * current sheet's, left out because the quotation already has it.
 *
 * A failed read THROWS: a quotation that silently dropped a style would go to the
 * buyer short a price, and look complete.
 */
export async function getSiblingCostingRecords(opportunityId: string | null, styleId: string | null): Promise<CostingRecord[]> {
  if (!opportunityId) return [];
  const s = await createClient();
  const { data, error } = await s
    .from("cost_sheets")
    .select("id, style_id, version")
    .eq("costing_type", "sample")
    .eq("opportunity_id", opportunityId)
    .not("style_id", "is", null)
    .neq("status", "superseded")
    .or("is_draft.is.null,is_draft.eq.false");
  if (error) throw new Error(`Could not load the sample's other costings: ${error.message}`);
  const latest = new Map<string, { id: string; version: number }>();
  for (const r of (data ?? []) as { id: string; style_id: string; version: number | null }[]) {
    if (r.style_id === styleId) continue;
    const v = r.version ?? 0;
    if ((latest.get(r.style_id)?.version ?? -1) < v) latest.set(r.style_id, { id: r.id, version: v });
  }
  const records = await Promise.all([...latest.values()].map((x) => getSampleCostingRecord(x.id)));
  return records.filter((r): r is CostingRecord => r != null);
}

/**
 * EVERY REVISION OF ONE COSTING NO, for the reports' revision history (client
 * 2026-10-09). One query, keyed on the code every revision shares; the superseded
 * ones are read too, since they are the point. A failed read THROWS: an empty
 * history would print as "never revised", which is a real and unremarkable answer.
 */
export async function getCostingRevisionSources(code: string | null): Promise<RevisionSource[]> {
  if (!code) return [];
  const s = await createClient();
  const { data, error } = await s
    .from("cost_sheets")
    .select("id, version, status, is_draft, costing_date, computed_fob, target_fob, profit_loss_pct, currency_code")
    .eq("code", code)
    .eq("costing_type", "sample")
    .order("version", { ascending: true });
  if (error) throw new Error(`Could not load this costing's revisions: ${error.message}`);
  const rows = ((data ?? []) as unknown as (Omit<RevisionSource, "computed_fob" | "target_fob" | "profit_loss_pct"> & {
    computed_fob: number | string | null;
    target_fob: number | string | null;
    profit_loss_pct: number | string | null;
  })[]).map((r) => ({
    ...r,
    computed_fob: r.computed_fob == null ? null : Number(r.computed_fob),
    target_fob: r.target_fob == null ? null : Number(r.target_fob),
    profit_loss_pct: r.profit_loss_pct == null ? null : Number(r.profit_loss_pct),
  }));
  return rows;
}

/**
 * THE APPROVAL FACTS OF ONE COSTING, for the reports' approval line (client
 * 2026-10-09). `decided_by` is a profile id; the name comes through
 * `creator_names()` (SECURITY DEFINER, id + name only) because `profiles` lets a
 * user read only their own row. A failed read THROWS — a silent null would print
 * "Approved automatically", which is a claim about the money.
 */
export async function getCostingApprovalFacts(id: string): Promise<ApprovalFacts | null> {
  const s = await createClient();
  const { data, error } = await s
    .from("cost_sheets")
    .select("status, is_draft, submitted_at, approved_at, decided_at, decided_by, decision_remark, profit_loss_pct")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Could not load this costing's approval: ${error.message}`);
  if (!data) return null;
  const r = data as unknown as {
    status: CostingStatus;
    is_draft: boolean | null;
    submitted_at: string | null;
    approved_at: string | null;
    decided_at: string | null;
    decided_by: string | null;
    decision_remark: string | null;
    profit_loss_pct: number | string | null;
  };
  let decidedByName: string | null = null;
  if (r.decided_by) {
    const { data: names } = await s.rpc("creator_names", { ids: [r.decided_by] });
    decidedByName = ((names ?? []) as { id: string; full_name: string | null }[])[0]?.full_name ?? null;
  }
  return {
    status: r.status,
    isDraft: !!r.is_draft,
    submittedAt: r.submitted_at,
    approvedAt: r.approved_at,
    decidedByName,
    decidedAt: r.decided_at,
    // The automatic clearance writes its own sentence into the remark; that is
    // the line's headline already, so it is not repeated as a "remark".
    remark: r.decision_remark && !/^cleared on submit/i.test(r.decision_remark) ? r.decision_remark : null,
    lowestMarginPct: r.profit_loss_pct == null ? null : Number(r.profit_loss_pct),
  };
}
