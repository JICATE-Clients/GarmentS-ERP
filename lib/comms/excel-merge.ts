/**
 * MERGED CELLS LOOK AS THEY DO IN EXCEL (user 2026-11-23, artifact "Excel Merged
 * Cells", option A). One reading for all three places a sheet is shown: the full
 * view, the file card and the shared PDF.
 *
 * It works on the cells a surface has ALREADY decided to show, so a merge with a
 * hidden or dropped row or column simply spans what is left.
 */
export type MergeCell = {
  isMerged?: boolean;
  address?: string;
  master?: { address?: string; alignment?: Partial<{ horizontal: string }> };
};

export type CellSpan = { rowSpan: number; colSpan: number; align?: "center" | "right" };
/** `at` holds each block's top-left cell and `covered` the rest, keyed "row:col". */
export type SheetSpans = { at: Record<string, CellSpan>; covered: Record<string, true> };

export const spanKey = (row: number, col: number) => `${row}:${col}`;

const alignOf = (h?: string): CellSpan["align"] =>
  h === "center" || h === "centerContinuous" ? "center" : h === "right" ? "right" : undefined;

export function sheetSpans(cells: MergeCell[][]): SheetSpans {
  const blocks = new Map<string, { y0: number; y1: number; x0: number; x1: number; align: CellSpan["align"] }>();
  cells.forEach((row, y) =>
    row.forEach((cell, x) => {
      const id = cell.isMerged ? cell.master?.address : undefined;
      if (!id) return;
      const b = blocks.get(id);
      if (!b) {
        blocks.set(id, { y0: y, y1: y, x0: x, x1: x, align: alignOf(cell.master?.alignment?.horizontal) });
        return;
      }
      b.y0 = Math.min(b.y0, y);
      b.y1 = Math.max(b.y1, y);
      b.x0 = Math.min(b.x0, x);
      b.x1 = Math.max(b.x1, x);
    }),
  );
  const out: SheetSpans = { at: {}, covered: {} };
  for (const b of blocks.values()) {
    const rowSpan = b.y1 - b.y0 + 1;
    const colSpan = b.x1 - b.x0 + 1;
    if (rowSpan === 1 && colSpan === 1) continue;
    out.at[spanKey(b.y0, b.x0)] = { rowSpan, colSpan, align: b.align };
    for (let y = b.y0; y <= b.y1; y++) {
      for (let x = b.x0; x <= b.x1; x++) {
        if (y !== b.y0 || x !== b.x0) out.covered[spanKey(y, x)] = true;
      }
    }
  }
  return out;
}
