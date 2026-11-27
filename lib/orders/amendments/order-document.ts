import type { GarmentOrderAmendment } from "./types";

/**
 * ONE GARMENT ORDER, AS THE EDITOR OPENS IT — and the slimmer row the LIST
 * holds (2026-11-25, Batch C of the performance audit).
 *
 * Until this date the list query embedded every child table of every order,
 * so the editor could open any row with no round trip. That was ~0.5 MB at 37
 * orders and grew with each one. The list now carries header columns plus the
 * three narrow embeds its own cells read; opening an order fetches ITS
 * document (`GET /api/orders/<id>/document`).
 *
 * THESE STRINGS ARE THE ONE DECLARATION OF WHAT AN ORDER IS MADE OF. The list
 * and the single-order read take their header from the same constant, and the
 * document's children live only here — because the failure this replaces is a
 * real one: on 2026-10-05 one child (`pack_type_lines`) went missing between
 * the read and `applyRows`, every saved order opened with an empty pack
 * composition, and the next Save wrote the empty grid back. A second, drifting
 * copy of this list would be that bug waiting to happen.
 *
 * `scripts/check-order-document.mts` reads every order through these constants
 * and through a frozen copy of the pre-2026-11-25 query, and fails on any
 * difference. Plain module (no "server-only") so that script can import it.
 */
export const ORDER_HEADER_SELECT =
  "*, sales_order:sales_orders(id,order_number,location_id), customer:customers(id,code,name)";

export const ORDER_CHILDREN_SELECT =
  "charges:garment_order_amendment_charges(*), " +
  "style_prices:garment_order_amendment_style_prices(*), " +
  "styles:garment_order_amendment_styles(*), " +
  "style_sizes:garment_order_amendment_style_sizes(*), " +
  "style_coordinates:garment_order_amendment_style_coordinates(*), " +
  "pack_components:garment_order_amendment_pack_components(*), " +
  "style_components:garment_order_amendment_style_components(*), " +
  "style_processes:garment_order_amendment_style_processes(*), " +
  "dyeings:garment_order_amendment_dyeings(*), " +
  "prints:garment_order_amendment_prints(*), " +
  "structures:garment_order_amendment_structures(*), " +
  "combos:garment_order_amendment_combos(*, structures:garment_order_amendment_combo_structures(*, components:garment_order_amendment_combo_components(*))), " +
  "price_details:garment_order_amendment_price_details(*), " +
  "approval_qtys:garment_order_amendment_approval_qtys(*), " +
  "pack_types:garment_order_amendment_pack_types(*), " +
  "pack_type_lines:garment_order_amendment_pack_type_lines(*), " +
  "ta_activities:garment_order_amendment_ta_activities(*), " +
  "ta_approvals:garment_order_amendment_ta_approvals(*), " +
  "quantities:garment_order_amendment_quantities(*, assort_lines:garment_order_amendment_assort_lines(*, sizes:garment_order_amendment_assort_line_sizes(*))), " +
  "country_sizes:garment_order_amendment_country_sizes(*), " +
  // The attached documents (0416) — the style JPG, the buyer's PDF order
  // sheet, shade cards. Metadata only; the bytes live in the private
  // `garment-order-docs` bucket and `storage_path` is the key.
  "files:garment_order_amendment_files(*)";

export const ORDER_DOCUMENT_SELECT = `${ORDER_HEADER_SELECT}, ${ORDER_CHILDREN_SELECT}`;

/**
 * WHAT A LIST ROW CARRIES BEYOND ITS HEADER — exactly the columns the list's
 * own cells read, and nothing else:
 *
 * - `quantities.po_qty` + `styles.po_qty` — the Quantity column and the
 *   "Has a quantity" facet (`orderQty`, through `totalQuantityPoQty`);
 * - the picture fields of `files` — the Thumbnail column (`GalleryFile`).
 */
export const ORDER_LIST_SELECT =
  `${ORDER_HEADER_SELECT}, ` +
  "quantities:garment_order_amendment_quantities(po_qty), " +
  "styles:garment_order_amendment_styles(po_qty), " +
  "files:garment_order_amendment_files(file_name,storage_path,mime_type,doc_kind,style_ref_no,is_primary,print_on_report)";

/** The child tables a list row leaves behind. */
type OrderChildKey =
  | "charges"
  | "style_prices"
  | "styles"
  | "style_sizes"
  | "style_coordinates"
  | "pack_components"
  | "style_components"
  | "style_processes"
  | "dyeings"
  | "prints"
  | "structures"
  | "combos"
  | "price_details"
  | "approval_qtys"
  | "pack_types"
  | "pack_type_lines"
  | "ta_activities"
  | "ta_approvals"
  | "quantities"
  | "country_sizes"
  | "files";

/** One row of the Garment Order LIST: the header, and the three narrow embeds above. */
export type GarmentOrderListRow = Omit<GarmentOrderAmendment, OrderChildKey> & {
  quantities: { po_qty: number | null }[];
  styles: { po_qty: number | null }[];
  files: Pick<
    GarmentOrderAmendment["files"][number],
    "file_name" | "storage_path" | "mime_type" | "doc_kind" | "style_ref_no" | "is_primary" | "print_on_report"
  >[];
};

const bySno = <T extends { sno: number }>(rows: T[] | undefined): T[] =>
  [...(rows ?? [])].sort((a, b) => a.sno - b.sno);

/**
 * The child grids in the order the editor shows them — by `sno`, nested
 * levels included. Moved here verbatim from `getAmendments` so the one-order
 * read sorts exactly as the list used to.
 */
export function normalizeOrderDocument(r: GarmentOrderAmendment): GarmentOrderAmendment {
  return {
    ...r,
    charges: bySno(r.charges),
    style_prices: bySno(r.style_prices),
    styles: bySno(r.styles),
    style_sizes: bySno(r.style_sizes),
    style_coordinates: bySno(r.style_coordinates),
    pack_components: bySno(r.pack_components),
    style_components: bySno(r.style_components),
    style_processes: bySno(r.style_processes),
    dyeings: bySno(r.dyeings),
    prints: bySno(r.prints),
    structures: bySno(r.structures),
    combos: bySno(r.combos).map((c) => ({
      ...c,
      structures: bySno(c.structures).map((st) => ({ ...st, components: bySno(st.components) })),
    })),
    price_details: bySno(r.price_details),
    approval_qtys: bySno(r.approval_qtys),
    pack_types: bySno(r.pack_types),
    pack_type_lines: bySno(r.pack_type_lines),
    /* EXECUTION ORDER, and `sno` is the only thing that states it. The ladder
       is Fabric Plan → … → Shipment; `target_date` runs the other way and would
       sort a refused (undated) row to the front, so sorting on the date would
       be a second, disagreeing answer to "what order is this ladder in?". */
    ta_activities: bySno(r.ta_activities),
    // No `sno` here — approvals carry no execution order (same note as
    // `AmendmentTaApproval` in types.ts), so there is nothing to sort by.
    ta_approvals: r.ta_approvals ?? [],
    quantities: bySno(r.quantities).map((q) => ({
      ...q,
      // Size cells have no `sno` — the ORDER of a ratio is the column order,
      // which the screen derives from the style's sizes, so they are left as
      // they come and looked up by `size_id`.
      assort_lines: bySno(q.assort_lines).map((l) => ({ ...l, sizes: l.sizes ?? [] })),
    })),
    country_sizes: bySno(r.country_sizes),
  };
}

/** What `GET /api/orders/<id>/document` answers. */
export type OrderDocumentLoad = { ok: true; doc: GarmentOrderAmendment } | { ok: false; error: string };
