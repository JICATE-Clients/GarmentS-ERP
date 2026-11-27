import { normName, sizeKey } from "@/lib/orders/po-import/match";
import type { ComponentRole } from "./types";

/**
 * THE BUYER'S WORDS → OUR MASTERS (doc/sample/ai-costing-implementation-plan.md, Part A;
 * shaped by the real tech pack 1000143743 CLCC327, user 2026-11-27).
 *
 * A buyer's PLM names a part by ITS words — "MAIN BODY", "BNT AND HALF MOON", "CARE
 * LABEL" — and our masters by ours: ALL BODY, NECK TAPE, "LABEL / WASHCARE LABEL". An
 * exact name match found almost nothing on that document. Two things close the gap,
 * both deterministic and both here, so a wrong match is a line to fix, not a model to
 * re-prompt:
 *
 *  - A ROLE per component (the reader classifies it — what the part IS) and, below,
 *    which of our component masters each role means, in order of preference. These are
 *    the factory's own names (`components.short_name`), so edit this list when the
 *    master changes.
 *  - WORD MATCHING with trade SYNONYMS: every word of the printed name must be in the
 *    master's name (order-free), after the synonyms are applied. ONE ANSWER OR NONE —
 *    when several masters fit, the candidates are listed for the merchandiser to pick,
 *    never "take the first".
 */

/**
 * A size as a comparable key: the PO reader's `sizeKey` (MEDIUM → M, 2XL → XXL) and then
 * the age suffix dropped — our size master writes youth sizes as 5/6YRS, 7/8YRS, 2YRS,
 * a buyer's tech pack as 5/6, 7/8, 2 (youth tee 1000143660, 2026-11-27).
 */
export function sizeMatchKey(label: string | null | undefined): string {
  return sizeKey(label).replace(/(\d)(YRS|YR|YEARS|Y)$/, "$1");
}

/** Our component masters a role means, most likely first. */
export const ROLE_MASTERS: Record<ComponentRole, readonly string[]> = {
  body: ["ALL BODY", "FRONT BODY"],
  front: ["FRONT BODY"],
  back: ["BACK BODY"],
  sleeve: ["SLEEVE"],
  neck_rib: ["NECK", "COLLAR", "NECK BINDING"],
  collar: ["COLLAR"],
  neck_tape: ["NECK TAPE", "NECK BINDING"],
  neck_binding: ["NECK BINDING", "NECK TAPE"],
  cuff: ["CUFF"],
  bottom_rib: ["BOTTOM RIB", "WAISTBAND"],
  waistband: ["WAISTBAND", "BOTTOM RIB"],
  hood: ["HOOD"],
  hood_lining: ["HOOD INNER"],
  pocket: ["POCKET", "LOWER POCKET", "UPPER POCKET"],
  placket: [],
  applique: ["APPLIQUE"],
  other: [],
};

/**
 * Word → the word our masters use. Applied to BOTH sides before matching, so the order
 * of the two names never matters. Grow it as real tech packs show new words.
 */
const SYNONYMS: Record<string, string> = {
  CARE: "WASHCARE",
  WASH_CARE: "WASHCARE",
  PRINT: "PRINTING",
  PRINTED: "PRINTING",
  EMBROIDERED: "EMBROIDERY",
  EMB: "EMBROIDERY",
  LBL: "LABEL",
  LABELS: "LABEL",
  TAGS: "TAG",
  HANGTAG: "TAG",
  POLYBAG: "POLY",
};

/** Words that say nothing about WHICH master: dropped before matching. */
const FILLER = new Set(["AND", "THE", "OF", "FOR", "WITH", "W", "A", "TO"]);

/** A name as a set of matching words: normalised, synonyms applied, filler dropped. */
export function words(name: string | null | undefined): string[] {
  return normName(name)
    .split(" ")
    .filter((w) => w && !FILLER.has(w))
    .map((w) => SYNONYMS[w] ?? w);
}

export type Match<T> = { hit: T; how: "name" | "words" | "role" } | { hit: null; candidates: T[] };

/**
 * One master for a printed name:
 *  1. the same name (normalised);
 *  2. the ONE master containing every word of the printed name (or the printed name
 *     containing every word of the master), synonyms applied.
 * Several fit → no hit, the candidates returned for the report.
 */
export function matchByWords<T extends { id: string; name: string }>(printed: string | null | undefined, opts: readonly T[]): Match<T> {
  const n = normName(printed);
  if (!n) return { hit: null, candidates: [] };
  const exact = opts.filter((o) => normName(o.name) === n);
  if (exact.length === 1) return { hit: exact[0], how: "name" };
  if (exact.length > 1) return { hit: null, candidates: exact };
  const mine = words(printed);
  if (!mine.length) return { hit: null, candidates: [] };
  const fits = opts.filter((o) => {
    const theirs = words(o.name);
    if (!theirs.length) return false;
    const a = new Set(theirs);
    const b = new Set(mine);
    return mine.every((w) => a.has(w)) || theirs.every((w) => b.has(w));
  });
  return fits.length === 1 ? { hit: fits[0], how: "words" } : { hit: null, candidates: fits };
}

/**
 * The masters sharing the most words with a printed name that fitted none — at least two
 * shared words, best three — offered as "closest", never chosen. A buyer adds technique
 * and brand words our masters do not carry: "HEAT TRANSFER MAIN LABEL" fits no label
 * item, but LABEL / MAIN & SIZE is plainly the family (youth tee 1000143660).
 */
export function closest<T extends { id: string; name: string }>(printed: string | null | undefined, opts: readonly T[]): T[] {
  const mine = new Set(words(printed));
  return opts
    .map((o) => ({ o, n: new Set(words(o.name).filter((w) => mine.has(w))).size }))
    .filter((x) => x.n >= 2)
    .sort((a, b) => b.n - a.n || a.o.name.length - b.o.name.length)
    .slice(0, 3)
    .map((x) => x.o);
}

/** A component: by its printed name first, then by its role's masters in order. */
export function matchComponent<T extends { id: string; name: string }>(
  printed: string,
  role: ComponentRole,
  opts: readonly T[],
): Match<T> {
  const byName = matchByWords(printed, opts);
  if (byName.hit) return byName;
  for (const want of ROLE_MASTERS[role] ?? []) {
    const o = opts.find((x) => normName(x.name) === normName(want));
    if (o) return { hit: o, how: "role" };
  }
  return byName;
}

/**
 * The draft fabric a printed fabric is: the ONE whose name shares the most meaningful
 * words with it ("PREM JERSEY 100% BCI COTTON JERSEY 250GSM" ↔ SINGLE JERSEY share
 * JERSEY; "1x1 RIB – 95% BCI COTTON, 5% ELASTANE" ↔ 1X1 LYCRA RIB share 1X1, RIB).
 * Fibre and number words are left out — every fabric is "100% COTTON" something.
 */
const FABRIC_NOISE = /^(\d+|\d+GSM|GSM|COTTON|BCI|POLYESTER|ELASTANE|SPANDEX|VISCOSE|ORGANIC|RECYCLED|PREM|PREMIUM|SILICONE|WASH|[A-Z]\d{3,}[A-Z0-9]*)$/;
export function matchFabric<T extends { key: string; name: string }>(printed: string | null | undefined, fabrics: readonly T[]): T | null {
  if (fabrics.length === 1) return fabrics[0];
  const mine = new Set(words(printed).filter((w) => !FABRIC_NOISE.test(w)));
  if (!mine.size) return null;
  let best: T | null = null;
  let bestScore = 0;
  let tie = false;
  for (const f of fabrics) {
    const score = new Set(words(f.name).filter((w) => mine.has(w))).size;
    if (score > bestScore) {
      best = f;
      bestScore = score;
      tie = false;
    } else if (score === bestScore && score > 0) tie = true;
  }
  return bestScore > 0 && !tie ? best : null;
}
