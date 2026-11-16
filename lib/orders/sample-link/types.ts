/**
 * APPROVED SAMPLE COSTING → ORDER — the shared contract (spec 2026-11-16).
 *
 * One file, three teams of readers: Order Entry (picker + prefill), Material
 * BOM / Order Budget (prefill), and the MD approval (Sample vs Order Budget).
 * PURE — no server-only import — so the screen and the actions read the same
 * shapes. The link itself is `garment_order_amendment_styles.sample_cost_sheet_id`
 * (0850), pointing at the APPROVED `cost_sheets` row (costing_type = 'sample').
 *
 * Owners:
 *   lib/orders/sample-link/service.ts   — listApprovedSampleCostings, loadSampleOrderSeed   (Order Entry teammate)
 *   lib/orders/sample-link/baseline.ts  — sampleBaselineOf / sampleBaselinesForOrders      (MD comparison teammate)
 */

/** One option in Order Entry ▸ Style ▸ "Fetch from Approved Sample / Costing". */
export type ApprovedSampleOption = {
  /** cost_sheets.id — the value stored on the style line. */
  id: string;
  /** "SMP/26-27/0042 / MEN'S PIQUE POLO" — `[Sample No] / [Style Name]`, see `sampleOptionLabel`. */
  label: string;
  /** opportunities.code (the Sample No). */
  smp_no: string | null;
  style_name: string;
  /** cost_sheets.code + revision, shown as the option's second line. */
  costing_code: string | null;
  version: number;
  buyer_id: string | null;
};

/** The spec's display rule, in one place: "[Approved Sample No] / [Style Name]". */
export const sampleOptionLabel = (smpNo: string | null, styleName: string | null): string =>
  [smpNo?.trim() || "—", styleName?.trim() || "—"].join(" / ");

/**
 * What a chosen sample hands the Order Entry style line. Master ids are
 * RESOLVED in the service; a name that matches no master comes back with
 * `*_id: null` and the name kept, so the screen can say what the sample said
 * (the `sq-copy.ts` rule: abstain rather than guess).
 */
export type SampleOrderSeed = {
  cost_sheet_id: string;
  smp_no: string | null;
  /** The Sample Entry header (opportunities) — the order header's matching fields. */
  header: {
    /** customers.id — the master the order's Customer uses. */
    customer_id: string | null;
    /** staff.id — both headers point at HR > Staff (0674 / 0721). */
    merchandiser_id: string | null;
    /** seasons.season_name / .season — the order stores the season by NAME. */
    season_name: string | null;
    season_code: string | null;
    season_year: number | null;
  };
  style: {
    style_name: string;
    description: string | null;
    article_no: string | null;
    /** The buyer's expected order qty on the sample style (`styles.order_qty`) —
     *  never `sample_qty`, the sample pieces made. Null when not stated. */
    po_qty: number | null;
    /** `styles.image_url` — a legacy picture link, only ever mentioned, never copied. */
    image_url: string | null;
    /** 'piece' | 'set' — the vocabulary both style lines store. */
    unit_kind: "piece" | "set" | null;
    /** Coordinate ids (items, class GAR), in entry order. */
    coordinates: string[];
    /** Coordinate x Component x Structure, as the costing weighed them. */
    components: { coordinate_id: string | null; component_id: string | null; structure_id: string | null }[];
    /** Garment / component processes — Order Entry's StyleProcessRow shape, minus `key`. */
    processes: { kind: "garment" | "component"; process_id: string; component_id: string | null; details: string }[];
    /** Colourway names (style_combos), in entry order. */
    combos: string[];
    /** Sample Entry files (bucket `sample-docs`) — copied, not linked, by `copySampleFilesToOrder`. */
    files: {
      doc_kind: "sketch" | "order_sheet" | null;
      file_name: string;
      storage_path: string;
      mime_type: string;
      size_bytes: number;
      is_primary: boolean;
      print_on_report: boolean;
    }[];
    /** Garment master category (categories.id) when resolvable. */
    style_category_id: string | null;
    /** That category's NAME — the order line stores both (a display cache beside the id). */
    style_category_name: string | null;
    /** Size names in the costing's order (S … 3XL). */
    sizes: string[];
    /** Quoted price per piece in the costing currency (null = not quoted). */
    fob_price: number | null;
    currency_code: string | null;
  };
  fabrics: {
    fabric_id: string | null;
    fabric_name: string | null;
    quality: string | null;
    /** The Composition master row whose name is the typed Quality, when exactly one is. */
    composition_id: string | null;
    gsm: number | null;
    /** The fabric ITEM of this structure whose yarn mix is the sample's — set only
     *  when exactly one active item matches (`matchFabricItem`). */
    item_id: string | null;
    /** How many active fabric items the structure holds (for "N candidates"). */
    item_candidates: number;
    /** Process route names in order (knitting, dyeing, …). */
    processes: string[];
  }[];
  trims: {
    item_id: string | null;
    description: string | null;
    /** Units per garment — a package trim's qty; null on a Direct trim (trims.ts). */
    consumption: number | null;
    /** INR rate per unit — pack price ÷ pack size; null on a Direct trim, whose
     *  per-unit rate needs the order's consumption (`sampleTrimUnitRate`). */
    rate: number | null;
    /** The trim's INR cost per garment as costed (calc.ts `trimCostPerPiece`);
     *  null when the line has a problem or costs nothing. */
    cost_per_piece: number | null;
  }[];
};

/**
 * THE SAMPLE QUOTE AS A BUDGET BASELINE — ₹ per piece, by BUDGET SOURCE (the
 * Cost Lines' heads) and, summed through the budget's own `BUCKET_OF_SOURCE`,
 * in the approval chart's four buckets — so the MD's matrix is `varianceRows`
 * with the sample on the left instead of V0, and the per-source split adds up
 * to the buckets by construction. The split is `sampleSourcesOf`
 * (`baseline-calc.ts`), which also says which heads a costing cannot answer.
 */
export type SampleSourceKey =
  | "yarn"
  | "fabric"
  | "yarn_process"
  | "fabric_process"
  | "material"
  | "material_process"
  | "garment_process"
  | "cmt"
  | "expense";

/** ₹ per piece per budget source; null = the costing has no such head (the
 *  cost, if any, sits in another head — `SOURCE_NOT_SPLIT` says which). */
export type SampleSourceQuote = Record<SampleSourceKey, number | null>;

export type SampleBaseline = {
  cost_sheet_id: string;
  smp_no: string | null;
  costing_code: string | null;
  /** cost_sheets.version — "Rev n" is `revisionShort(version)`. */
  version: number;
  /** When the buyer approved it (cost_sheets.approved_at). */
  approved_at: string | null;
  bySource: SampleSourceQuote;
  perPiece: { fabric: number; process: number; trims: number; cmt_overheads: number };
  /** Selling price per piece in INR (quoted, else calculated × exchange rate). */
  sellingPerPiece: number | null;
  /** Profit % of the SELLING PRICE (as the budget's margin is % of sales) —
   *  not the costing's own Margin %, which is % of net cost. */
  marginPct: number | null;
};
