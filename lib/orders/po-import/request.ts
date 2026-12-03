import type Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { poDraftSchema } from "./types";
import { aiModelFromEnv } from "../../ai/models";

/**
 * The request body for reading a buyer PO — split out of `anthropic.ts`
 * (which is `server-only`) so `scripts/check-po-import-match.mts` can assert
 * its shape without an API key or a server runtime.
 */

// GarmentS 2026-12-03: Haiku 5.5 by default for cost; AI_READER_MODEL switches it
// (lib/ai/models.ts). The tech-pack reader imports this same constant.
export const PO_READER_MODEL = aiModelFromEnv("AI_READER_MODEL");

export type PoReadInput =
  | { kind: "pdf"; base64: string }
  | { kind: "image"; base64: string; mediaType: "image/jpeg" | "image/png" | "image/webp" }
  | { kind: "text"; text: string; fileName: string };

const SYSTEM = [
  "You read garment buyers' purchase orders for an apparel exporter and return their contents as data.",
  "Copy values exactly as the document states them; never invent a value that is not on the document. Use null for anything absent or unreadable.",
  "Dates: return YYYY-MM-DD. Convert printed dates using the document's own convention; if a date is ambiguous (for example 03/04/2026 with no other clue), still convert it but list its path in `uncertain`.",
  "Currency: return the ISO 4217 code when the document makes it clear (a $ on a US buyer's PO is USD).",
  "`customer_name` is the company that ISSUED the PO (the buyer), never the supplier, factory, agent or ship-to warehouse.",
  "Lines: one entry per style + colour + ship-to + delivery date, so a colour split over two destinations or dates is two entries; `country` is that line's destination country when printed. Sub-total and total rows are not lines, and a style repeated on a summary page is read once. A price of 0.00 is an empty cell: null. `unit_price` is the price paid to the supplier, never a retail price.",
  "`sizes` lists every size column with its ordered quantity in pieces; omit sizes with no quantity. When a size ratio and a number of packs are printed, the quantity is ratio x packs. If quantities are given in packs or cartons, convert to pieces only when the pieces per pack is printed, otherwise give the printed figure and list the path in `uncertain`.",
  "`stated_total_qty` and `stated_total_value` are the totals PRINTED on the document — never your own sums. Null when not printed.",
  "`uncertain` lists the paths you are not sure of, like \"header.po_date\", \"lines.2.colour\", \"lines.0.sizes\". `notes`: AT MOST 3 lines separated by a line break, each under 15 words, in plain words for a merchandiser, only for a problem that could make the order wrong (an unreadable page, two different dates or prices for one thing). Never describe what you did, what matched, or anything already in another field. Null when there is none.",
  "`pictures`: for each style shown as a WHOLE GARMENT (photo or sketch), its `style_ref_no` as on its lines and `box` = [page, left, top, right, bottom]: the 1-based page, then percentages (0-100) of that page from its top-left corner, tight around the front view with sleeves and hem inside. Never a logo, label or swatch. An empty list when no garment is shown.",
].join("\n");

const INSTRUCTION =
  "Read this buyer purchase order and return the header, the order lines with size-wise quantities and unit prices, the printed totals, and where each garment is pictured.";

function contentOf(input: PoReadInput): Anthropic.Beta.BetaContentBlockParam[] {
  switch (input.kind) {
    case "pdf":
      return [
        { type: "document", source: { type: "base64", media_type: "application/pdf", data: input.base64 } },
        { type: "text", text: INSTRUCTION },
      ];
    case "image":
      return [
        { type: "image", source: { type: "base64", media_type: input.mediaType, data: input.base64 } },
        { type: "text", text: INSTRUCTION },
      ];
    case "text":
      return [
        {
          type: "text",
          text: `${INSTRUCTION}\n\nThe PO is a spreadsheet ("${input.fileName}"), given below as comma-separated rows, one sheet after another.\n\n${input.text}`,
        },
      ];
  }
}

/**
 * Per the claude-api skill: the current default model; structured outputs via
 * `output_config.format` (validated against the same Zod schema the rest of
 * the feature reads); refusal fallbacks in their `"default"` form, whose beta
 * header is `server-side-fallback-2026-07-01`; non-streaming at 16k tokens.
 */
export function poReadRequest(input: PoReadInput) {
  return {
    model: PO_READER_MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default" as const,
    output_config: { effort: "medium" as const, format: betaZodOutputFormat(poDraftSchema) },
    system: SYSTEM,
    messages: [{ role: "user" as const, content: contentOf(input) }],
  };
}
