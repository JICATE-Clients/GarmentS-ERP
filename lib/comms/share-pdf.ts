"use client";

import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { excelCellText } from "./excel-format";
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
const DRAWABLE = /^[\t\n\r\x20-\x7E\xA0-\xFF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/;

function drawable(text: string): string {
  const t = text.replace(/₹\s?/g, "Rs. ").replace(/[​-‍﻿]/g, "");
  if (!DRAWABLE.test(t)) throw new NotPdfable("It has text a PDF here cannot show, such as Tamil");
  return t;
}

type MergeAware = { address?: string; master?: { address?: string } };

async function excelPdf(data: ArrayBuffer): Promise<jsPDF> {
  const mod = await import("exceljs");
  const ExcelJS = (mod as unknown as { default?: typeof import("exceljs") }).default ?? mod;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  let drawn = false;
  for (const ws of wb.worksheets) {
    if (ws.state !== "visible") continue;
    const cols: number[] = [];
    for (let c = 1; c <= ws.columnCount; c++) if (!ws.getColumn(c).hidden) cols.push(c);
    const rows: string[][] = [];
    for (let r = 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      if (row.hidden) continue;
      rows.push(
        cols.map((c) => {
          const cell = row.getCell(c);
          // A merged block prints once, in its top-left cell.
          const m = cell as unknown as MergeAware;
          if (m.master?.address && m.master.address !== m.address) return "";
          return drawable(excelCellText(cell));
        }),
      );
    }
    while (rows.length && rows[rows.length - 1].every((x) => !x)) rows.pop();
    if (rows.length === 0) continue;
    const used = rows.reduce((w, r) => Math.max(w, r.reduceRight((i, x, j) => (i < 0 && x ? j : i), -1) + 1), 1);
    const body = rows.map((r) => r.slice(0, used));
    const columnStyles: Record<number, { cellWidth: number }> = {};
    for (let c = 0; c < used; c++) {
      const longest = body.reduce((n, r) => Math.max(n, r[c].length), 0);
      columnStyles[c] = { cellWidth: Math.min(180, Math.max(30, longest * 3.8 + 6)) };
    }
    if (drawn) doc.addPage();
    drawn = true;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text(drawable(ws.name), MARGIN, MARGIN);
    autoTable(doc, {
      body,
      startY: MARGIN + 8,
      margin: MARGIN,
      theme: "grid",
      tableWidth: "wrap",
      horizontalPageBreak: true,
      horizontalPageBreakRepeat: 0,
      columnStyles,
      styles: { fontSize: 7, cellPadding: 2, overflow: "linebreak" },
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
