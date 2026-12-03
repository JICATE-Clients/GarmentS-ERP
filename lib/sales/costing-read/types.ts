import { z } from "zod";

/**
 * WHAT THE TECH PACK READER RETURNS (doc/sample/ai-costing-implementation-plan.md, Part A).
 *
 * The shape Claude is asked to fill (structured output, `request.ts`) and the shape
 * `applyTechPack` reads — one declaration for both, so the reader cannot hand back a
 * field the applier ignores, or the reverse. Client-safe: no server code here.
 *
 * Every value is copied as the document prints it. Null is "not on the document",
 * never a guess — the same rule the buyer-PO reader works to.
 *
 * SHAPED BY A REAL TECH PACK (user 2026-11-27: 1000143743 CLCC327 RAMONE TS L, a
 * buyer PLM export, 14 pages). What that document taught, and where it lives here:
 *  - its BOM prints Weight / Yield / Price as 0.00 / $0.0 everywhere — empty template
 *    cells. So weights here are null-or-positive, and the size CHART is read instead
 *    (`measurements`), from which our own code works grams out (`estimate.ts`);
 *  - its part names are the buyer's ("MAIN BODY", "BNT AND HALF MOON"), not ours, so
 *    each component carries a ROLE the reader classifies and `vocab.ts` maps;
 *  - its header and artwork page disagree on the style number — `product` is read so
 *    the costing can be checked against it, and contradictions go in `notes`.
 */

const num = z.number().nullable();

/** What a part of the garment IS — the reader classifies, `vocab.ts` maps to our masters. */
export const COMPONENT_ROLES = [
  "body",
  "front",
  "back",
  "sleeve",
  "neck_rib",
  "collar",
  "neck_tape",
  "neck_binding",
  "cuff",
  "bottom_rib",
  "waistband",
  "hood",
  "hood_lining",
  "pocket",
  "placket",
  "applique",
  "other",
] as const;
export type ComponentRole = (typeof COMPONENT_ROLES)[number];

/** What a size-chart point measures — only these feed the weight estimate. `sleeve_length_cb`
 *  is a sleeve measured from the CENTRE-BACK NECK (3-point: across the shoulder and down the
 *  sleeve, youth tee 1000143660); `armhole` stands in for a missing bicep. */
export const MEASURE_KINDS = ["body_length", "chest", "sweep", "sleeve_length", "sleeve_length_cb", "across_shoulder", "bicep", "armhole", "neck_opening", "neck_rib_height", "other"] as const;
export type MeasureKind = (typeof MEASURE_KINDS)[number];

export const techPackSchema = z.object({
  /** Who and what the document is for — read to check it is the costing's style. Season,
   *  colours and buyer were read and used by nothing; they made room for `picture`. */
  product: z.object({
    number: z.string().nullable(),
    name: z.string().nullable(),
    description: z.string().nullable(),
  }),
  style_name: z.string().nullable(),
  /** The size run printed, in order — "S", "M", "L", "XL". Empty when none is printed. */
  sizes: z.array(z.string()),
  components: z.array(
    z.object({
      /** The part as the document names it: "MAIN BODY", "RIB 1X1", "BNT AND HALF MOON". */
      name: z.string(),
      role: z.enum(COMPONENT_ROLES),
      /** The fabric as printed for this part: "Q426M065 - PREM JERSEY 100% BCI COTTON JERSEY 250GSM". */
      fabric: z.string().nullable(),
      /** GSM as one number; a printed range (310–320) is given as its midpoint and listed in `uncertain`. */
      gsm: num,
      /** One weight in grams for every size, when a real (non-zero) weight is printed. */
      grams: num,
      /** Grams per size, when the document gives real ones size-wise. */
      grams_by_size: z.array(z.object({ size: z.string(), grams: z.number() })),
    }),
  ),
  /** The graded size chart — read faithfully; the weight estimate is OUR arithmetic, not the reader's. */
  measurements: z.object({
    unit: z.enum(["in", "cm"]).nullable(),
    sample_size: z.string().nullable(),
    points: z.array(
      z.object({
        name: z.string(),
        kind: z.enum(MEASURE_KINDS),
        /** True for a flat (½) measure — chest, sweep, bicep measured across. */
        half_measure: z.boolean(),
        values: z.array(z.object({ size: z.string(), value: z.number() })),
      }),
    ),
  }),
  trims: z.array(
    z.object({
      name: z.string(),
      /** Consumption per garment — pieces, or metres for a length trim. Null when not printed (0.00 is not printed). */
      qty_per_garment: num,
      unit: z.string().nullable(),
    }),
  ),
  /** Value-adding garment processes: print, embroidery, wash, appliqué. */
  processes: z.array(z.object({ name: z.string(), kind: z.enum(["embellishment", "cmt"]) })),
  /** The construction notes, one short line each ("Sleeve hem: single fold, 2N coverstitch 0.25″"). */
  construction: z.array(z.string()),
  /** Only real prices the document prints — $0.00 is not a price. */
  rates: z.array(z.object({ what: z.string(), rate: z.number(), unit: z.string().nullable() })),
  /** WHERE THE GARMENT IS DRAWN (user 2026-12-03: "tech pack should read image too"):
   *  [page, left, top, right, bottom] — a 1-based page, then a box in % of that page from
   *  its top-left. Empty when no whole garment is shown; `picture.ts` cuts it out.
   *  A FLAT LIST, not an object: this schema sits at the API's grammar limit, and a
   *  nullable object of five numbers was refused ("compiled grammar is too large"). */
  picture: z.array(z.number()),
  /** Paths the reader is unsure of, like "components.2.gsm". */
  uncertain: z.array(z.string()),
  /** What a costing person should know — a contradiction, an unreadable page. One short line each. */
  notes: z.string().nullable(),
});

export type TechPack = z.infer<typeof techPackSchema>;

/**
 * ONE THING THE TECH PACK COULD NOT SETTLE, ASKED IN THE PANEL (user 2026-12-03: "if
 * something is missing, ask in an open panel and fill"). Each is one row: what the tech
 * pack calls it, which master it is, and a figure. `fixed` = the master is known and only
 * the figure is asked. `answers.ts` writes the answer into the draft.
 */
export type TechPackAsk = {
  key: string;
  kind: "fabric" | "part" | "trim" | "process";
  /** The tech pack's own words for it. */
  label: string;
  fixed: string | null;
  /** The masters that nearly fit, offered first in the list. */
  near: string[];
  /** The draft row the answer belongs to, once there is one (a fabric, trim or process line). */
  rowKey: string | null;
  /** The fabric as printed — what ties a part, or a weight line, to its fabric question. */
  fabric: string | null;
  /** part: its component master, once known. fabric: every component cut from it. */
  componentIds: string[];
  /** part: its weight when the read has one, and its GSM. */
  grams: WeightEntry[];
  gsm: number | null;
  /** process: which list to pick from. */
  processKind: "cmt" | "embellishment" | null;
};
/** One weight to write: a style size (null = every size) and its grams. */
export type WeightEntry = { size: string | null; grams: number };
export type AskAnswer = { id: string | null; value: string };

/** What one read did to the draft — shown in the panel, one line per entry. */
export type TechPackReport = {
  /** Read first: the wrong file, a contradiction, an unsure field. */
  warnings: string[];
  filled: string[];
  /** A value was already typed there, so it was left as it was. */
  kept: string[];
  /** What is still missing — asked, never invented. */
  asks: TechPackAsk[];
  /** For reading, not filling: the construction notes behind the CMT rate. */
  info: string[];
};

/** The files a read can take: what Claude accepts as a document or an image. */
export const READABLE_MIME = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
export type ReadableMime = (typeof READABLE_MIME)[number];
export const isReadable = (mime: string | null | undefined): mime is ReadableMime =>
  (READABLE_MIME as readonly string[]).includes(mime ?? "");
