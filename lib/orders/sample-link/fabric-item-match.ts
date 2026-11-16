/**
 * WHICH FABRIC ITEM IS THE SAMPLE'S FABRIC? (user 2026-11-16, SMP/26-27/0017)
 *
 * A sample costing names a fabric STRUCTURE (0698: it is priced before the
 * cloth exists) plus the yarn mix it was priced on. The order's fabric is an
 * ITEM, and one structure holds many (1X1 LYCRA RIB: 9; SLUB JERSEY: 2). What
 * tells them apart is the yarn mix — the material master composes a fabric's
 * name from it ("SOLID SLUB JERSEY (30'S POLYCOTTON SLUB (COTTON 60%, POLYESTER
 * 40%)) 100%") and stores it as `material_mixings` rows.
 *
 * ONE ANSWER OR NONE. An item is chosen only when EXACTLY ONE active item of the
 * structure matches; zero or several leave it blank and report how many there
 * were, so the operator picks. Never "take the first".
 *
 * Two tests, in order:
 *   1. BY ID — the item's `material_mixings` yarns are exactly the sample's yarn
 *      items, with the same % wherever both sides state one. Used whenever every
 *      sample yarn names its item and at least one candidate has mixings.
 *   2. BY NAME — every sample yarn's name, with its % when stated ("… 100%"),
 *      appears in the item's name, compared with case and spacing folded. Only
 *      when the id test found nothing to decide on.
 *
 * PURE. Vectors: scripts/check-fabric-item-match.mts.
 */

export type SampleYarn = { item_id: string | null; name: string; mix_pct: number | null };

export type FabricItemCandidate = {
  id: string;
  name: string;
  /** The item's `material_mixings` (yarn item + blend %), possibly empty. */
  mixings: { yarn_id: string; blend_pct: number | null }[];
};

export type FabricItemMatch = { item_id: string | null; candidates: number; matched: number };

/** Case and spacing folded; spaces around brackets, commas and % removed. */
export const foldName = (v: string): string =>
  v
    .toUpperCase()
    .replace(/\s+/g, " ")
    .replace(/\s*([(),%])\s*/g, "$1")
    .trim();

const samePct = (a: number | null, b: number | null) => a == null || b == null || Math.abs(a - b) < 0.01;

function matchesById(c: FabricItemCandidate, yarns: readonly SampleYarn[]): boolean {
  if (!c.mixings.length || c.mixings.length !== yarns.length) return false;
  return yarns.every((y) => c.mixings.some((m) => m.yarn_id === y.item_id && samePct(m.blend_pct, y.mix_pct)));
}

function matchesByName(c: FabricItemCandidate, yarns: readonly SampleYarn[]): boolean {
  const name = foldName(c.name);
  return yarns.every((y) => {
    const n = foldName(y.name);
    if (!n) return false;
    if (y.mix_pct == null) return name.includes(n);
    const pct = `${Number(y.mix_pct.toFixed(2))}%`;
    // "(YARN)100%" — the composed name brackets the yarn — or "YARN100%".
    return name.includes(`(${n})${pct}`) || name.includes(`${n}${pct}`);
  });
}

export function matchFabricItem(
  candidates: readonly FabricItemCandidate[],
  yarns: readonly SampleYarn[],
): FabricItemMatch {
  const n = candidates.length;
  if (!n) return { item_id: null, candidates: 0, matched: 0 };
  const named = yarns.filter((y) => y.item_id || y.name.trim());
  // No yarn mix on the sample: nothing to tell the items apart by, even one.
  if (!named.length) return { item_id: null, candidates: n, matched: 0 };

  const allIds = named.every((y) => !!y.item_id);
  if (allIds && candidates.some((c) => c.mixings.length)) {
    const hits = candidates.filter((c) => matchesById(c, named));
    if (hits.length) return { item_id: hits.length === 1 ? hits[0].id : null, candidates: n, matched: hits.length };
  }
  const hits = candidates.filter((c) => matchesByName(c, named));
  return { item_id: hits.length === 1 ? hits[0].id : null, candidates: n, matched: hits.length };
}
