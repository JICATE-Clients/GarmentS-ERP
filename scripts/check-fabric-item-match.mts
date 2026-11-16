/**
 * Vectors for `matchFabricItem` (lib/orders/sample-link/fabric-item-match.ts):
 * which fabric ITEM of a structure is the sample costing's fabric. Run with
 * `npx --yes tsx scripts/check-fabric-item-match.mts`.
 */
import { matchFabricItem, type FabricItemCandidate, type SampleYarn } from "../lib/orders/sample-link/fabric-item-match";

let failed = 0;
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

// SMP/26-27/0017: SLUB JERSEY holds two items; the yarn mix names one.
const slub: FabricItemCandidate[] = [
  { id: "slub-pc", name: "SOLID SLUB JERSEY (30'S POLYCOTTON SLUB (COTTON 60%, POLYESTER 40%)) 100%", mixings: [] },
  { id: "slub-c", name: "SOLID SLUB JERSEY (30'S COTTON SLUB) 100%", mixings: [] },
];
const slubYarn: SampleYarn[] = [{ item_id: null, name: "30'S POLYCOTTON SLUB (COTTON 60%, POLYESTER 40%)", mix_pct: 100 }];
eq("SLUB JERSEY by name → the one polycotton item", matchFabricItem(slub, slubYarn), { item_id: "slub-pc", candidates: 2, matched: 1 });
eq(
  "SLUB JERSEY, case and spacing differ → still one",
  matchFabricItem(slub, [{ item_id: null, name: "30's polycotton slub ( cotton 60% , polyester 40% )", mix_pct: 100 }]),
  { item_id: "slub-pc", candidates: 2, matched: 1 },
);

// 1X1 LYCRA RIB: nine items, a yarn mix none of them is made of.
const rib: FabricItemCandidate[] = Array.from({ length: 9 }, (_, i) => ({
  id: `rib-${i}`,
  name: `1X1 LYCRA RIB (${20 + i}'S COMBED COTTON 95%, LYCRA 5%)`,
  mixings: [],
}));
eq(
  "RIB, 9 items, no match → blank with 9 candidates",
  matchFabricItem(rib, [{ item_id: null, name: "40'S MODAL", mix_pct: 100 }]),
  { item_id: null, candidates: 9, matched: 0 },
);

// By id: mixings decide, and win over a name that would also match two.
const byId: FabricItemCandidate[] = [
  { id: "a", name: "SJ (Y1) 100%", mixings: [{ yarn_id: "y1", blend_pct: 100 }] },
  { id: "b", name: "SJ (Y1) 100% MELANGE", mixings: [{ yarn_id: "y1", blend_pct: 60 }, { yarn_id: "y2", blend_pct: 40 }] },
];
eq("by id → the single-yarn item", matchFabricItem(byId, [{ item_id: "y1", name: "Y1", mix_pct: 100 }]), {
  item_id: "a",
  candidates: 2,
  matched: 1,
});
eq(
  "by id, two-yarn blend → the blend",
  matchFabricItem(byId, [
    { item_id: "y1", name: "Y1", mix_pct: 60 },
    { item_id: "y2", name: "Y2", mix_pct: 40 },
  ]),
  { item_id: "b", candidates: 2, matched: 1 },
);

// Two items equally matching → blank, never the first.
eq(
  "two equal matches → blank",
  matchFabricItem(
    [
      { id: "x", name: "SJ (Y1) 100%", mixings: [] },
      { id: "z", name: "SJ (Y1) 100% (2)", mixings: [] },
    ],
    [{ item_id: null, name: "Y1", mix_pct: 100 }],
  ),
  { item_id: null, candidates: 2, matched: 2 },
);

// No yarn mix on the sample → nothing chosen, even with one candidate.
eq("no yarn mix, one item → blank", matchFabricItem([slub[0]], []), { item_id: null, candidates: 1, matched: 0 });
eq("no items → blank", matchFabricItem([], slubYarn), { item_id: null, candidates: 0, matched: 0 });

if (failed) {
  console.error(`check-fabric-item-match: ${failed} failed`);
  process.exit(1);
}
console.log("check-fabric-item-match: all vectors pass");
