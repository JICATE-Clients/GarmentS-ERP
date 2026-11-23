"use client";

import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { excelCellText } from "./excel-format";
import { sheetSpans, spanKey, type MergeCell } from "./excel-merge";
import { sanitizeHtml } from "./file-preview";

/**
 * EXCEL AND WORD LEAVE PULSE AS A PDF (user 2026-11-23, artifact "Pulse: Share
 * Excel files", option B). Chrome refuses to hand a real .xlsx or .docx to
 * another app, and a PDF goes through. Loaded only when a file needs it, and
 * made in the browser, so the file reaches no outside converter.
 *
 * WHAT THE SHEET SHOWS IS WHAT IS SENT: every visible row and column (the
 * viewer's 1,000-row cap does not apply), and never a hidden sheet, row or
 * column. Those are often where a costing keeps what the buyer must not see.
 *
 * A VALUE THE PDF CANNOT DRAW STOPS THE CONVERSION. The built-in PDF font has no
 * Tamil, and would print it as wrong characters with no error, so such a file
 * throws `NotPdfable` and is never sent as a damaged PDF.
 */
export class NotPdfable extends Error {}

const MARGIN = 28;
const SHEET_MARGIN = 16;
const SHEET_FONT = 7;
const SHEET_MIN_FONT = 5;
const SHEET_PADDING = 1;
const SHEET_MAX_ROW_SPAN = 20;
const DRAWABLE = /^[\t\n\r\x20-\x7E\xA0-\xFF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/;

function drawable(text: string): string {
  const t = text.replace(/₹\s?/g, "Rs. ").replace(/[​-‍﻿]/g, "");
  if (!DRAWABLE.test(t)) throw new NotPdfable("It has text a PDF here cannot show, such as Tamil");
  return t;
}

async function excelPdf(data: ArrayBuffer): Promise<jsPDF> {
  const mod = await import("exceljs");
  const ExcelJS = (mod as unknown as { default?: typeof import("exceljs") }).default ?? mod;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  // COMPACT, EVERY COLUMN ON ONE PAGE (user 2026-11-23, artifact "Compact Excel
  // PDF", option A). Columns used to spill onto extra pages: a 264-row register
  // took 10 pages and 479 KB, and now takes 5 pages and about 35 KB at the same
  // text size. A sheet too wide for A4 shrinks to SHEET_MIN_FONT, then wraps.
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4", compress: true });
  const avail = doc.internal.pageSize.getWidth() - SHEET_MARGIN * 2;
  let drawn = false;
  for (const ws of wb.worksheets) {
    if (ws.state !== "visible") continue;
    const cols: number[] = [];
    for (let c = 1; c <= ws.columnCount; c++) if (!ws.getColumn(c).hidden) cols.push(c);
    // Every cell of a merge reads as its value here, so a row or column that
    // only continues a merge is not mistaken for a blank one and dropped.
    const allRows: string[][] = [];
    const allCells: MergeCell[][] = [];
    for (let r = 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      if (row.hidden) continue;
      const text = cols.map((c) => drawable(excelCellText(row.getCell(c))));
      if (!text.some(Boolean)) continue;
      allRows.push(text);
      allCells.push(cols.map((c) => row.getCell(c) as unknown as MergeCell));
    }
    if (allRows.length === 0) continue;
    const keep = cols.map((_, i) => i).filter((i) => allRows.some((r) => r[i]));
    const rows = allRows.map((r) => keep.map((i) => r[i]));
    const spans = sheetSpans(allCells.map((r) => keep.map((i) => r[i])));
    // The PDF table cannot draw a merge taller than a page, so a long one is
    // drawn in blocks, each carrying the value. A page never shows a blank.
    for (const [key, s] of Object.entries(spans.at)) {
      if (s.rowSpan <= SHEET_MAX_ROW_SPAN) continue;
      const [y, x] = key.split(":").map(Number);
      for (let off = 0; off < s.rowSpan; off += SHEET_MAX_ROW_SPAN) {
        const start = spanKey(y + off, x);
        delete spans.covered[start];
        spans.at[start] = { ...s, rowSpan: Math.min(SHEET_MAX_ROW_SPAN, s.rowSpan - off) };
      }
    }

    // A merged title is not allowed to widen the one column it starts in.
    doc.setFont("helvetica", "normal");
    doc.setFontSize(SHEET_FONT);
    const natural = keep.map((_, c) => {
      let w = 0;
      rows.forEach((r, y) => {
        const key = spanKey(y, c);
        if (spans.covered[key] || (spans.at[key]?.colSpan ?? 1) > 1) return;
        for (const l of r[c].split("\n")) w = Math.max(w, doc.getTextWidth(l));
      });
      return Math.min(150, Math.max(16, w + SHEET_PADDING * 2 + 1));
    });
    const total = natural.reduce((a, b) => a + b, 0);
    const scale = Math.min(1, avail / total);
    const columnStyles: Record<number, { cellWidth: number }> = {};
    natural.forEach((w, c) => {
      columnStyles[c] = { cellWidth: w * scale };
    });
    // A row wholly inside merges has no cell of its own and would draw at zero
    // height, squashing the merge, so it is left out and the merge spans less.
    const solid = rows.map((r, y) => r.every((_, x) => spans.covered[spanKey(y, x)]));
    const body = rows.flatMap((r, y) => {
      if (solid[y]) return [];
      return [
        r.flatMap((content, x) => {
          const key = spanKey(y, x);
          if (spans.covered[key]) return [];
          const s = spans.at[key];
          if (!s) return [{ content }];
          return [
            {
              content,
              colSpan: s.colSpan,
              rowSpan: s.rowSpan - solid.slice(y, y + s.rowSpan).filter(Boolean).length,
              styles: { valign: "middle" as const, ...(s.align ? { halign: s.align } : {}) },
            },
          ];
        }),
      ];
    });

    if (drawn) doc.addPage();
    drawn = true;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text(drawable(ws.name), SHEET_MARGIN, SHEET_MARGIN + 4);
    autoTable(doc, {
      body,
      startY: SHEET_MARGIN + 10,
      margin: SHEET_MARGIN,
      theme: "grid",
      tableWidth: total * scale,
      columnStyles,
      styles: { fontSize: Math.max(SHEET_MIN_FONT, SHEET_FONT * scale), cellPadding: SHEET_PADDING, overflow: "linebreak", lineWidth: 0.25 },
    });
  }
  if (!drawn) throw new NotPdfable("The sheet is empty");
  return doc;
}

async function wordPdf(data: ArrayBuffer): Promise<jsPDF> {
  const mammoth = await import("mammoth");
  const { value } = await mammoth.convertToHtml({ arrayBuffer: data });
  const root = new DOMParser().parseFromString(`<div>${sanitizeHtml(value)}</div>`, "text/html").body.firstElementChild!;
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const width = doc.internal.pageSize.getWidth() - MARGIN * 2;
  const bottom = doc.internal.pageSize.getHeight() - MARGIN;
  let y = MARGIN;
  let wrote = false;

  const room = (h: number) => {
    if (y + h > bottom) {
      doc.addPage();
      y = MARGIN;
    }
  };
  const write = (raw: string, size: number, bold: boolean, indent = 0) => {
    const text = drawable(raw.replace(/\s+/g, " ").trim());
    if (!text) return;
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    const line = size * 1.3;
    for (const l of doc.splitTextToSize(text, width - indent) as string[]) {
      room(line);
      doc.text(l, MARGIN + indent, y + size);
      y += line;
    }
    y += size * 0.5;
    wrote = true;
  };
  const image = (img: Element) => {
    const src = img.getAttribute("src") ?? "";
    const type = /^data:image\/png/i.test(src) ? "PNG" : /^data:image\/jpe?g/i.test(src) ? "JPEG" : null;
    if (!type) throw new NotPdfable("It has a picture a PDF here cannot show");
    const p = doc.getImageProperties(src);
    const w = Math.min(width, p.width * 0.75);
    const h = Math.min(bottom - MARGIN, (p.height / p.width) * w);
    room(h);
    doc.addImage(src, type, MARGIN, y, (p.width / p.height) * h > w ? w : (p.width / p.height) * h, h);
    y += h + 6;
    wrote = true;
  };
  const block = (el: Element, indent = 0) => {
    const tag = el.tagName;
    for (const img of tag === "TABLE" ? [] : Array.from(el.querySelectorAll(":scope > img, :scope > * > img"))) image(img);
    if (tag === "IMG") return image(el);
    if (tag === "TABLE") {
      const body = Array.from(el.querySelectorAll("tr")).map((tr) =>
        Array.from(tr.children).map((c) => ({
          content: drawable((c.textContent ?? "").trim()),
          colSpan: Number(c.getAttribute("colspan")) || 1,
          rowSpan: Number(c.getAttribute("rowspan")) || 1,
        })),
      );
      autoTable(doc, { body, startY: y, margin: MARGIN, theme: "grid", styles: { fontSize: 9, cellPadding: 3, overflow: "linebreak" } });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
      wrote = true;
      return;
    }
    if (tag === "UL" || tag === "OL") {
      Array.from(el.children).forEach((li, i) => {
        const nested = Array.from(li.children).filter((c) => c.tagName === "UL" || c.tagName === "OL");
        const own = li.cloneNode(true) as Element;
        own.querySelectorAll("ul,ol").forEach((n) => n.remove());
        write(`${tag === "OL" ? `${i + 1}.` : "-"} ${own.textContent ?? ""}`, 11, false, indent + 12);
        nested.forEach((n) => block(n, indent + 12));
      });
      return;
    }
    const heading = /^H([1-6])$/.exec(tag);
    if (heading) return write(el.textContent ?? "", Math.max(12, 22 - Number(heading[1]) * 2), true);
    write(el.textContent ?? "", 11, false, indent);
  };
  Array.from(root.children).forEach((el) => block(el));
  if (!wrote) throw new NotPdfable("The document is empty");
  return doc;
}

/** The file as a PDF under the same name. Throws `NotPdfable` with a reason. */
export async function filePdf(file: File, kind: "excel" | "word"): Promise<File> {
  const data = await file.arrayBuffer();
  let doc: jsPDF;
  try {
    doc = kind === "excel" ? await excelPdf(data) : await wordPdf(data);
  } catch (e) {
    if (e instanceof NotPdfable) throw e;
    throw new NotPdfable("It could not be read");
  }
  const name = `${file.name.replace(/\.[^.]+$/, "") || "attachment"}.pdf`;
  return new File([doc.output("blob")], name, { type: "application/pdf" });
}
