import type Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { PO_READER_MODEL } from "@/lib/orders/po-import/request";
import { techPackSchema, type ReadableMime } from "./types";

/**
 * The request body for reading a style's tech pack into costing data (plan Part A).
 * Built the way the buyer-PO reader's is (`lib/orders/po-import/request.ts`): the
 * same model, structured output against the one Zod schema the applier reads,
 * the default refusal fallbacks. Split from `anthropic.ts` (server-only) so it can
 * be checked without a key.
 */

export type TechPackInput = { base64: string; mime: ReadableMime };

const SYSTEM = [
  "You read garment tech packs and spec sheets for an apparel exporter's costing department, and return what a costing needs as data.",
  "Copy values exactly as the document states them; never invent a value. Use null, or an empty list, for anything absent or unreadable.",
  "",
  "BUYER PLM EXPORTS (Centric, FlexPLM and similar — a cover page, a 'Design BOM' by section, construction pages, a graded measurement chart) follow these rules:",
  "- A BOM cell showing 0, 0.00, 0.000 or $0.00 for weight, weight/unit, yield, quantity or price is an EMPTY TEMPLATE CELL, not a value. Return null for it. Never return a weight, quantity or price of zero.",
  "- An 'X' in a size column means only that the material is used in that size; it is not a quantity.",
  "- The same BOM is often printed twice (once by size, once by colourway). Read each component once.",
  "- Sections: 'Product' and 'Preassembled Components' are fabric parts (components). 'Labels', 'Product Packaging', 'Shipping Packaging' and 'Ready to Order Packaging' are trims. Skip sections that list no material.",
  "",
  "COMPONENTS are the parts the garment is cut from. Give each:",
  "- `name` exactly as printed (MAIN BODY, RIB 1X1, BNT AND HALF MOON). When ONE BOM line names several parts that share a material (\"Main Body, BNT\"), return ONE component PER PART, each with that material;",
  "- `role` — what the part IS, judged from its name, its fabric AND the construction pages: the knit body of a tee or sweatshirt whose sleeves are not listed separately is `body`; a rib used for the neck/collar band is `neck_rib`; a back-neck tape (BNT) or half moon is `neck_tape`; a rib at the hem is `bottom_rib`; anything you cannot place is `other`;",
  "- `fabric` exactly as printed, material code included;",
  "- `gsm` as a number — for a printed range (310-320 GSM) give the midpoint and list the path in `uncertain`;",
  "- `grams` / `grams_by_size` ONLY when a real, non-zero weight per garment is printed. Never estimate a weight from measurements: the costing system does that itself from the size chart.",
  "",
  "MEASUREMENTS: copy the graded measurement chart faithfully — every point of measure with its value in every size, the unit (in or cm) and the sample size. Classify each point's `kind`: front/body length from HPS = body_length; chest = chest; sweep/bottom width = sweep; sleeve length from the shoulder seam (not underarm) = sleeve_length; sleeve length measured from the CENTRE-BACK NECK (\"from CB neck\", \"3pt\") = sleeve_length_cb; across shoulder seam to seam = across_shoulder; bicep = bicep; armhole (straight or curved) = armhole; neck opening / minimum neck stretch = neck_opening; neck rib, neck band or trim height = neck_rib_height; everything else = other. Copy size labels exactly as printed (2, 5/6, 13/14, XS). `half_measure` is true for a flat measure taken across the garment (chest, sweep, bicep, a '1/2 measure').",
  "",
  "TRIMS: labels, tags, buttons, zips, elastic, thread, poly bags, cartons — name each by what it is (MAIN LABEL, CARE LABEL, COPYRIGHT LABEL, THREAD), keeping a buyer code only inside the name if that is all there is. A heat-transfer or printed label is a LABEL (a trim), not a garment print. `qty_per_garment` only when a real non-zero consumption is printed.",
  "PROCESSES: value-adding steps only — print, embroidery, wash, appliqué, as `embellishment`. When artwork is shown but its technique is not stated, return one process named 'ARTWORK (technique not stated)' and list it in `uncertain`; never guess screen print or DTG.",
  "CONSTRUCTION: one short line per construction note (seam, hem, neck finish, stitch type and gauge) in `construction`. These are not processes.",
  "RATES: only real prices the document prints. $0.00 is not a price — then return an empty list.",
  "",
  "`product`: the product / style number, product name and description named on the document.",
  "`uncertain` lists the paths you are not sure of, like \"components.1.gsm\". `notes`: AT MOST 3 lines separated by a line break, each under 15 words, in plain words for a merchandiser — only a contradiction that could change the cost (two style numbers, two GSMs for one fabric), naming both values. Never list empty cells, what you left out, or anything already in another field. Null when there is none.",
  "`picture`: where the WHOLE GARMENT is best shown, so it can be cut out as the style's photo. Prefer a front view in colour (a photo or rendered sketch with its artwork), then a front flat sketch. Never a logo, a label, an artwork-only panel, a fabric swatch or a construction detail. Give five numbers [page, left, top, right, bottom]: the 1-based page of this document, then the box as percentages (0-100) of that page from its top-left corner, tight around the front view only, with the sleeves and hem inside. An empty list when no whole garment is shown.",
].join("\n");

const INSTRUCTION =
  "Read this tech pack and return the product, the size run, the components with their role, fabric and GSM, the graded measurement chart, the trims, the processes, the construction notes, any real printed prices, and where the garment is pictured.";

export function techPackRequest(input: TechPackInput) {
  const doc: Anthropic.Beta.BetaContentBlockParam =
    input.mime === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: input.base64 } }
      : { type: "image", source: { type: "base64", media_type: input.mime, data: input.base64 } };
  return {
    model: PO_READER_MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default" as const,
    output_config: { effort: "medium" as const, format: betaZodOutputFormat(techPackSchema) },
    system: SYSTEM,
    messages: [{ role: "user" as const, content: [doc, { type: "text" as const, text: INSTRUCTION }] }],
  };
}
