"use client";

/**
 * OPEN A FILE INSIDE PULSE, WITHOUT DOWNLOADING IT (user 2026-11-21, artifact
 * "Pulse – Open files without downloading", option C — Slack's way).
 *
 * The loaders behind components/comms/file-viewer.tsx. Every file is read from
 * Pulse's own private bucket through a short-lived link signed for the VIEWER
 * (attachmentLinks: storage's read policy decides), fetched into memory and
 * drawn here — never handed to a Google or Microsoft viewer, never saved to
 * the device.
 *
 *   PDF          pdfjs-dist, page by page onto canvases (works on Android,
 *                whose browser downloads a PDF instead of showing it).
 *   Excel .xlsx  exceljs, each sheet a table.
 *   Word .docx   mammoth → HTML, then SANITISED here (a .docx can carry a
 *                `javascript:` link; only plain tags, http(s)/mailto links and
 *                data:image pictures survive).
 *   CSV / TXT    read as text.
 * Old binary .doc / .xls and PowerPoint are not previewable and still download.
 */

import { attachmentLinks } from "./attachment-actions";
import { excelCellText } from "./excel-format";
import { sheetSpans, type MergeCell, type SheetSpans } from "./excel-merge";

export type PreviewKind = "pdf" | "word" | "excel" | "csv" | "text";

const KINDS: Record<string, PreviewKind> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "word",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "excel",
  "text/csv": "csv",
  "text/plain": "text",
};

export function previewKind(mime: string, fileName = ""): PreviewKind | null {
  const k = KINDS[mime.toLowerCase()];
  if (k) return k;
  // Some phones send a CSV as text/plain or octet-stream: trust the extension then.
  if (/\.csv$/i.test(fileName) && /^(text\/|application\/(octet-stream|vnd\.ms-excel))/i.test(mime)) return "csv";
  return null;
}

/** Above this a preview would hold too much in a phone's memory; the file still downloads. */
export const PREVIEW_MAX_BYTES = 20 * 1024 * 1024;
/** Page 1 on a PDF's file card is drawn only for files up to this size. */
export const THUMB_MAX_BYTES = 8 * 1024 * 1024;
/**
 * An Excel card's limit is far lower: a workbook is read whole on the page's
 * own thread, and a 1.1 MB file held a laptop for 1.8 s (8.3 MB: 9.9 s), which
 * would freeze a phone mid-scroll. Larger files keep the plain card and still open.
 */
export const EXCEL_THUMB_MAX_BYTES = 512 * 1024;
/** Rows / columns a sheet or CSV shows; the rest is said, not drawn. */
export const MAX_ROWS = 1000;
export const MAX_COLS = 60;

// ---- bytes, fetched once per file and kept for the few last opened --------

const bytes = new Map<string, Promise<ArrayBuffer>>();

export function fileBytes(path: string): Promise<ArrayBuffer> {
  const hit = bytes.get(path);
  if (hit) return hit;
  const p = (async () => {
    const r = await attachmentLinks([path]);
    const url = r.ok ? r.links[0]?.url : null;
    if (!url) throw new Error("no-link");
    const res = await fetch(url);
    if (!res.ok) throw new Error(`http-${res.status}`);
    return res.arrayBuffer();
  })();
  bytes.set(path, p);
  p.catch(() => bytes.delete(path));
  // Keep the last six files only.
  while (bytes.size > 6) bytes.delete(bytes.keys().next().value as string);
  return p;
}

// ---- PDF -------------------------------------------------------------------

type PdfJs = typeof import("pdfjs-dist");
let pdfjs: Promise<PdfJs> | null = null;

/**
 * pdf.js and its worker. The worker is a copy of
 * node_modules/pdfjs-dist/build/pdf.worker.min.mjs in public/vendor, NAMED BY
 * VERSION so an upgrade that forgets to copy it fails loudly (404) instead of
 * pairing a new library with an old worker. To upgrade: install the new
 * pdfjs-dist, then copy its worker to public/vendor/pdf.worker-<version>.min.mjs.
 */
export function loadPdfJs(): Promise<PdfJs> {
  pdfjs ??= import("pdfjs-dist").then((m) => {
    m.GlobalWorkerOptions.workerSrc = `/vendor/pdf.worker-${m.version}.min.mjs`;
    return m;
  });
  return pdfjs;
}

export async function openPdf(path: string) {
  const [m, data] = await Promise.all([loadPdfJs(), fileBytes(path)]);
  // pdf.js takes ownership of the buffer it is given, so it gets a copy and
  // the cached bytes stay usable for the next open.
  return m.getDocument({ data: new Uint8Array(data.slice(0)) }).promise;
}

// ---- Word ------------------------------------------------------------------

const KEEP = new Set([
  "P", "H1", "H2", "H3", "H4", "H5", "H6", "STRONG", "B", "EM", "I", "U", "S", "SUB", "SUP",
  "UL", "OL", "LI", "TABLE", "THEAD", "TBODY", "TR", "TD", "TH", "BR", "A", "IMG", "BLOCKQUOTE", "PRE", "CODE",
]);

/** Plain tags only: no script, style, event handler or non-web link survives. */
export function sanitizeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild as HTMLElement;
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      if (!KEEP.has(child.tagName)) {
        // Unknown wrapper: keep its text and children, drop the tag. Script-like tags go whole.
        if (["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "SVG", "MATH", "TEMPLATE"].includes(child.tagName)) {
          child.remove();
          continue;
        }
        walk(child);
        child.replaceWith(...Array.from(child.childNodes));
        continue;
      }
      for (const attr of Array.from(child.attributes)) {
        const n = attr.name.toLowerCase();
        const v = attr.value.trim();
        const ok =
          (child.tagName === "A" && n === "href" && /^(https?:|mailto:)/i.test(v)) ||
          (child.tagName === "IMG" && n === "src" && /^data:image\/(png|jpe?g|gif|webp);/i.test(v)) ||
          (child.tagName === "IMG" && n === "alt") ||
          ((child.tagName === "TD" || child.tagName === "TH") && (n === "colspan" || n === "rowspan") && /^\d{1,3}$/.test(v));
        if (!ok) child.removeAttribute(attr.name);
      }
      if (child.tagName === "A") {
        child.setAttribute("target", "_blank");
        child.setAttribute("rel", "noopener noreferrer");
      }
      walk(child);
    }
  };
  walk(root);
  return root.innerHTML;
}

export async function wordHtml(path: string): Promise<string> {
  const [mammoth, data] = await Promise.all([import("mammoth"), fileBytes(path)]);
  const r = await mammoth.convertToHtml({ arrayBuffer: data });
  return sanitizeHtml(r.value);
}

// ---- Excel / CSV / TXT -----------------------------------------------------

export type Sheet = { name: string; rows: string[][]; spans: SheetSpans; totalRows: number; totalCols: number };

export async function excelSheets(path: string): Promise<Sheet[]> {
  const [mod, data] = await Promise.all([import("exceljs"), fileBytes(path)]);
  const ExcelJS = (mod as unknown as { default?: typeof import("exceljs") }).default ?? mod;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  return wb.worksheets.map((ws) => {
    const rows: string[][] = [];
    const totalCols = Math.min(ws.columnCount, 16384);
    const cols = Math.min(totalCols, MAX_COLS);
    for (let r = 1; r <= Math.min(ws.rowCount, MAX_ROWS); r++) {
      const row = ws.getRow(r);
      const out: string[] = [];
      for (let c = 1; c <= cols; c++) {
        let t = "";
        try {
          t = excelCellText(row.getCell(c));
        } catch {
          t = "";
        }
        out.push(t);
      }
      rows.push(out);
    }
    // Trailing empty rows and columns are noise in a preview.
    while (rows.length && rows[rows.length - 1].every((x) => !x)) rows.pop();
    let w = rows.reduce((m, r) => Math.max(m, r.reduceRight((i, x, j) => (i < 0 && x ? j : i), -1) + 1), 0);
    w = Math.max(w, 1);
    const spans = sheetSpans(
      rows.map((_, y) => {
        const row = ws.getRow(y + 1);
        return Array.from({ length: w }, (_, x) => row.getCell(x + 1) as unknown as MergeCell);
      }),
    );
    return { name: ws.name, rows: rows.map((r) => r.slice(0, w)), spans, totalRows: ws.rowCount, totalCols };
  });
}

/**
 * THE TOP OF A SHEET ON ITS FILE CARD (user 2026-11-23, artifact "Pulse: Excel
 * Preview Like PDF", option A). The first visible sheet that has anything on it.
 *
 * A HIDDEN SHEET, ROW OR COLUMN NEVER REACHES THE CARD, and is not counted in
 * `sheets` either: that is often where a costing keeps what others must not see,
 * and the card is on screen without anyone choosing to open the file.
 */
export type SheetGlance = { rows: string[][]; spans: SheetSpans; sheets: number };

const GLANCE_ROWS = 7;
const GLANCE_COLS = 6;
/** How far down to look for the first rows with something in them. */
const GLANCE_SCAN_ROWS = 200;

const glances = new Map<string, Promise<SheetGlance | null>>();
// One workbook is read at a time, so a chat full of them cannot stall a phone.
let glanceQueue: Promise<unknown> = Promise.resolve();

async function readGlance(path: string): Promise<SheetGlance | null> {
  const [mod, data] = await Promise.all([import("exceljs"), fileBytes(path)]);
  const ExcelJS = (mod as unknown as { default?: typeof import("exceljs") }).default ?? mod;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  const visible = wb.worksheets.filter((ws) => ws.state === "visible");
  for (const ws of visible) {
    const cols: number[] = [];
    for (let c = 1; c <= Math.min(ws.columnCount, MAX_COLS); c++) if (!ws.getColumn(c).hidden) cols.push(c);
    const rows: string[][] = [];
    const cells: MergeCell[][] = [];
    for (let r = 1; r <= Math.min(ws.rowCount, GLANCE_SCAN_ROWS) && rows.length < GLANCE_ROWS; r++) {
      const row = ws.getRow(r);
      if (row.hidden) continue;
      const out = cols.map((c) => {
        try {
          return excelCellText(row.getCell(c)).trim();
        } catch {
          return "";
        }
      });
      if (!out.some(Boolean)) continue;
      rows.push(out);
      cells.push(cols.map((c) => row.getCell(c) as unknown as MergeCell));
    }
    if (rows.length === 0) continue;
    // A blank spacer column would spend one of the few columns the card has.
    const used = cols.map((_, i) => i).filter((i) => rows.some((r) => r[i])).slice(0, GLANCE_COLS);
    return {
      rows: rows.map((r) => used.map((i) => r[i])),
      spans: sheetSpans(cells.map((r) => used.map((i) => r[i]))),
      sheets: visible.length,
    };
  }
  return null;
}

export function excelGlance(path: string): Promise<SheetGlance | null> {
  const hit = glances.get(path);
  if (hit) return hit;
  const p = glanceQueue.then(() => readGlance(path));
  glanceQueue = p.catch(() => null);
  glances.set(path, p);
  p.catch(() => glances.delete(path));
  while (glances.size > 30) glances.delete(glances.keys().next().value as string);
  return p;
}

export async function fileText(path: string): Promise<string> {
  const data = await fileBytes(path);
  return new TextDecoder("utf-8").decode(data);
}

/** RFC 4180-ish: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): { rows: string[][]; totalRows: number } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  let total = 0;
  const s = text.replace(/^﻿/, "");
  const push = () => {
    row.push(cell);
    cell = "";
  };
  const end = () => {
    push();
    total++;
    if (rows.length < MAX_ROWS) rows.push(row.slice(0, MAX_COLS));
    row = [];
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") push();
    else if (ch === "\n") end();
    else if (ch !== "\r") cell += ch;
  }
  if (cell || row.length) end();
  return { rows, totalRows: total };
}
