"use client";

import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, ExternalLink, FileWarning, Loader2, Minus, Plus, Share2, X } from "lucide-react";
import type { CommAttachment } from "@/lib/comms/types";
import { fileKind } from "@/lib/comms/attachments";
import {
  MAX_COLS,
  MAX_ROWS,
  PREVIEW_MAX_BYTES,
  THUMB_MAX_BYTES,
  EXCEL_THUMB_MAX_BYTES,
  excelGlance,
  excelSheets,
  fileText,
  openPdf,
  parseCsv,
  previewKind,
  wordHtml,
  type PreviewKind,
  type Sheet,
  type SheetGlance,
} from "@/lib/comms/file-preview";
import { spanKey, type SheetSpans } from "@/lib/comms/excel-merge";
import { useModalGuard } from "@/lib/reload-guard";
import { cn } from "@/lib/utils";
import { fileSize } from "./message-body";

/** May this attachment open in the viewer? (PDF, Word .docx, Excel .xlsx, CSV, TXT, up to 20 MB.) */
export function canPreview(a: CommAttachment): boolean {
  return previewKind(a.mime_type, a.file_name) !== null && a.size_bytes <= PREVIEW_MAX_BYTES;
}

type PdfDoc = Awaited<ReturnType<typeof openPdf>>;

/**
 * The file viewer (user 2026-11-21, artifact "Pulse – Open files without
 * downloading", option C; loaders in lib/comms/file-preview.ts). The photo
 * viewer's dark full-screen layer: the file's name and size on top with
 * − / + zoom, Download, Share and Open in a new tab; the file beneath.
 * Esc or ✕ closes it. Hand-rolled like PhotoViewer, so it registers with the
 * reload guard itself and consumes its own Escape.
 */
export function FileViewer({
  attachment: a,
  onClose,
  onDownload,
  downloading,
  onShare,
  sharing = false,
  shareReady = false,
  onOpenTab,
}: {
  attachment: CommAttachment;
  onClose: () => void;
  onDownload: (a: CommAttachment) => void;
  downloading: boolean;
  /** Absent where the browser cannot share a file. */
  onShare?: (a: CommAttachment) => void;
  sharing?: boolean;
  /** The browser refused the first tap: the icon turns green for the next one. */
  shareReady?: boolean;
  /** Absent for a type the browser cannot show in a tab. */
  onOpenTab?: (a: CommAttachment) => void;
}) {
  useModalGuard(true);
  const kind = previewKind(a.mime_type, a.file_name) as PreviewKind;
  const rootRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [pages, setPages] = useState<number | null>(null);

  // Take the keys on open; hand focus back to the file card on close.
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    rootRef.current?.focus();
    return () => back?.focus?.();
  }, []);

  const zoomBy = (d: number) => setZoom((z) => Math.min(3, Math.max(0.5, Math.round((z + d) * 100) / 100)));

  function onKeyDown(e: ReactKeyboardEvent) {
    if (e.key === "Escape") onClose();
    else if ((e.key === "+" || e.key === "=") && kind !== "text") zoomBy(0.25);
    else if ((e.key === "-" || e.key === "_") && kind !== "text") zoomBy(-0.25);
    else if (e.key === "0") setZoom(1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  const icon =
    "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[#e5e7eb] hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#60a5fa] disabled:opacity-40";

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${a.file_name}, ${fileKind(a.mime_type, a.file_name)}`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="fixed inset-0 z-[120] flex flex-col bg-[#1a1d21] text-[#f3f4f6] outline-none"
    >
      <div className="flex h-14 shrink-0 items-center gap-1 pl-4 pr-2 md:gap-2 md:pl-5 md:pr-3">
        <div className="min-w-0 flex-1">
          {/* truncate-reveal: exempt -- the full name is the dialog's label and the title tooltip */}
          <div className="truncate text-sm font-semibold" title={a.file_name}>
            {a.file_name}
          </div>
          <div className="text-xs text-[#a1a8b5]">
            {fileKind(a.mime_type, a.file_name)} · {fileSize(a.size_bytes)}
            {pages ? ` · ${pages} page${pages === 1 ? "" : "s"}` : ""}
          </div>
        </div>
        {kind !== "text" && (
          <>
            <button type="button" onClick={() => zoomBy(-0.25)} disabled={zoom <= 0.5} aria-label="Zoom out (−)" title="Zoom out (−)" className={cn(icon, "max-sm:hidden")}>
              <Minus className="h-5 w-5" />
            </button>
            <span className="w-12 text-center text-[13px] tabular-nums text-[#d1d5db] max-sm:hidden" aria-live="polite">
              {Math.round(zoom * 100)}%
            </span>
            <button type="button" onClick={() => zoomBy(0.25)} disabled={zoom >= 3} aria-label="Zoom in (+)" title="Zoom in (+)" className={cn(icon, "max-sm:hidden")}>
              <Plus className="h-5 w-5" />
            </button>
          </>
        )}
        {onOpenTab && (
          <button type="button" onClick={() => onOpenTab(a)} aria-label="Open in a new tab" title="Open in a new tab" className={cn(icon, "max-sm:hidden")}>
            <ExternalLink className="h-5 w-5" />
          </button>
        )}
        {onShare && (
          <button type="button" onClick={() => onShare(a)} disabled={sharing} aria-label={shareReady ? "File is ready, share it" : "Share to another app"} title="Share" className={cn(icon, shareReady && "bg-success-solid text-white hover:bg-success-solid-hover")}>
            {sharing ? <Loader2 className="h-5 w-5 animate-spin" /> : <Share2 className="h-5 w-5" />}
          </button>
        )}
        <button type="button" onClick={() => onDownload(a)} disabled={downloading} aria-label="Download" title="Download" className={icon}>
          {downloading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Download className="h-5 w-5" />}
        </button>
        <button type="button" onClick={onClose} aria-label="Close (Esc)" title="Close (Esc)" className={icon}>
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {kind === "pdf" ? (
          <PdfPages path={a.storage_path} zoom={zoom} onPages={setPages} onDownload={() => onDownload(a)} />
        ) : kind === "word" ? (
          <WordDoc path={a.storage_path} zoom={zoom} onDownload={() => onDownload(a)} />
        ) : kind === "excel" ? (
          <ExcelBook path={a.storage_path} zoom={zoom} onDownload={() => onDownload(a)} />
        ) : (
          <TextFile path={a.storage_path} csv={kind === "csv"} zoom={zoom} onDownload={() => onDownload(a)} />
        )}
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------

function Loading({ what }: { what: string }) {
  return (
    <p className="flex h-full items-center justify-center gap-2 text-sm text-[#a1a8b5]">
      <Loader2 className="h-4 w-4 animate-spin" /> Opening the {what}…
    </p>
  );
}

function Failed({ onDownload }: { onDownload: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-sm text-[#a1a8b5]" role="alert">
      <FileWarning className="h-6 w-6" aria-hidden />
      This file could not be shown here.
      <button
        type="button"
        onClick={onDownload}
        className="rounded-control bg-white px-4 py-2 text-sm font-semibold text-[#111827] hover:bg-[#f3f4f6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#60a5fa]"
      >
        Download it instead
      </button>
    </div>
  );
}

/** Every page, drawn when it nears the screen and redrawn at the new zoom. */
function PdfPages({ path, zoom, onPages, onDownload }: { path: string; zoom: number; onPages: (n: number) => void; onDownload: () => void }) {
  const [doc, setDoc] = useState<PdfDoc | null | "error">(null);
  const [ratio, setRatio] = useState(1.414);
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    let live = true;
    let opened: PdfDoc | null = null;
    openPdf(path).then(
      async (d) => {
        opened = d;
        const p1 = await d.getPage(1);
        const v = p1.getViewport({ scale: 1 });
        if (!live) return;
        setRatio(v.height / v.width);
        setDoc(d);
        onPages(d.numPages);
      },
      () => live && setDoc("error"),
    );
    return () => {
      live = false;
      void opened?.loadingTask.destroy();
    };
  }, [path, onPages]);

  // The page width follows the pane (max 900px at 100%) and the zoom.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pageW = Math.max(200, Math.min(900, width - 24) * zoom);

  return (
    <div ref={boxRef} className="min-h-full w-full">
      {doc === null ? (
        <Loading what="PDF" />
      ) : doc === "error" ? (
        <Failed onDownload={onDownload} />
      ) : (
        <div className="flex flex-col items-center gap-3 px-3 py-4" style={{ minWidth: pageW + 24 }}>
          {Array.from({ length: doc.numPages }, (_, i) => (
            <PdfPage key={i} doc={doc} n={i + 1} width={pageW} ratio={ratio} />
          ))}
        </div>
      )}
    </div>
  );
}

function PdfPage({ doc, n, width, ratio }: { doc: PdfDoc; n: number; width: number; ratio: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(n <= 2);
  const [h, setH] = useState(width * ratio);

  useEffect(() => {
    if (near) return;
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "800px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near) return;
    let task: { cancel: () => void } | null = null;
    let live = true;
    void doc.getPage(n).then((page) => {
      const canvas = ref.current;
      if (!live || !canvas) return;
      const base = page.getViewport({ scale: 1 });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const v = page.getViewport({ scale: (width / base.width) * dpr });
      canvas.width = Math.floor(v.width);
      canvas.height = Math.floor(v.height);
      setH((width * base.height) / base.width);
      const t = page.render({ canvas, viewport: v });
      task = t;
      t.promise.catch(() => {});
    });
    return () => {
      live = false;
      task?.cancel();
    };
  }, [doc, n, width, near]);

  return (
    <canvas
      ref={ref}
      aria-label={`Page ${n}`}
      className="shrink-0 rounded-sm bg-white shadow-[0_2px_10px_rgba(0,0,0,.4)]"
      style={{ width, height: near ? h : width * ratio }}
    />
  );
}

function WordDoc({ path, zoom, onDownload }: { path: string; zoom: number; onDownload: () => void }) {
  const [html, setHtml] = useState<string | null | "error">(null);
  useEffect(() => {
    let live = true;
    wordHtml(path).then(
      (h) => live && setHtml(h),
      () => live && setHtml("error"),
    );
    return () => {
      live = false;
    };
  }, [path]);
  if (html === null) return <Loading what="document" />;
  if (html === "error") return <Failed onDownload={onDownload} />;
  return (
    <div className="px-3 py-4">
      <article
        className={cn(
          "mx-auto max-w-[52rem] rounded-sm bg-white px-6 py-8 text-[#1f2937] shadow-[0_2px_10px_rgba(0,0,0,.4)] md:px-12",
          "[&_h1]:mb-3 [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:mb-2 [&_h2]:mt-5 [&_h2]:text-xl [&_h2]:font-bold [&_h3]:mb-2 [&_h3]:mt-4 [&_h3]:font-bold",
          "[&_p]:mb-2 [&_ul]:mb-2 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:mb-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_a]:text-[#1d4ed8] [&_a]:underline",
          "[&_table]:mb-3 [&_table]:border-collapse [&_td]:border [&_td]:border-[#d1d5db] [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-[#d1d5db] [&_th]:px-2 [&_th]:py-1 [&_img]:max-w-full",
        )}
        style={{ fontSize: `${15 * zoom}px`, lineHeight: 1.55 }}
        // Sanitised in lib/comms/file-preview.ts (sanitizeHtml): plain tags only.
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}

function ExcelBook({ path, zoom, onDownload }: { path: string; zoom: number; onDownload: () => void }) {
  const [sheets, setSheets] = useState<Sheet[] | null | "error">(null);
  const [at, setAt] = useState(0);
  useEffect(() => {
    let live = true;
    excelSheets(path).then(
      (s) => live && setSheets(s),
      () => live && setSheets("error"),
    );
    return () => {
      live = false;
    };
  }, [path]);
  if (sheets === null) return <Loading what="spreadsheet" />;
  if (sheets === "error" || sheets.length === 0) return <Failed onDownload={onDownload} />;
  const s = sheets[Math.min(at, sheets.length - 1)];
  return (
    <div className="flex min-h-full flex-col">
      {sheets.length > 1 && (
        <div role="tablist" aria-label="Sheets" className="sticky top-0 z-10 flex shrink-0 gap-1 overflow-x-auto bg-[#1a1d21] px-3 pb-2 pt-1">
          {sheets.map((x, i) => (
            <button
              key={x.name + i}
              type="button"
              role="tab"
              aria-selected={i === at}
              onClick={() => setAt(i)}
              className={cn(
                "shrink-0 rounded-control px-3 py-1.5 text-[13px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#60a5fa]",
                i === at ? "bg-white text-[#111827]" : "text-[#d1d5db] hover:bg-white/10",
              )}
            >
              {x.name}
            </button>
          ))}
        </div>
      )}
      <Grid rows={s.rows} spans={s.spans} zoom={zoom} more={rowsNote(s.totalRows, s.rows.length, s.totalCols)} header={false} />
    </div>
  );
}

function rowsNote(totalRows: number, shownRows: number, totalCols = 0): string | null {
  const parts: string[] = [];
  if (totalRows > MAX_ROWS) parts.push(`the first ${MAX_ROWS.toLocaleString("en-IN")} of ${totalRows.toLocaleString("en-IN")} rows`);
  if (totalCols > MAX_COLS) parts.push(`the first ${MAX_COLS} of ${totalCols} columns`);
  if (shownRows === 0) return "This sheet is empty.";
  return parts.length ? `Showing ${parts.join(" and ")}. Download the file to see everything.` : null;
}

/** A sheet or CSV as a plain spreadsheet: row numbers down the side, column letters on top. */
function Grid({
  rows,
  spans,
  zoom,
  more,
  header,
}: {
  rows: string[][];
  /** Excel's merged cells; a CSV has none. */
  spans?: SheetSpans;
  zoom: number;
  more: string | null;
  header: boolean;
}) {
  const w = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const letter = (i: number) => {
    let s = "";
    for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  };
  const body = header ? rows.slice(1) : rows;
  return (
    <div className="px-3 pb-4">
      {more && <p className="mb-2 text-xs text-[#a1a8b5]">{more}</p>}
      <div className="overflow-auto rounded-sm bg-white shadow-[0_2px_10px_rgba(0,0,0,.4)]">
        <table className="border-collapse text-[#1f2937]" style={{ fontSize: `${13 * zoom}px` }}>
          <thead>
            <tr>
              <th className="sticky left-0 border border-[#d1d5db] bg-[#eef2f7] px-2 py-1 text-[#6b7280]" />
              {Array.from({ length: w }, (_, i) => (
                <th key={i} className="border border-[#d1d5db] bg-[#eef2f7] px-2 py-1 text-left font-semibold text-[#374151]">
                  {header ? rows[0]?.[i] ?? "" : letter(i)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((r, ri) => (
              <tr key={ri}>
                <td className="sticky left-0 border border-[#d1d5db] bg-[#eef2f7] px-2 py-1 text-right tabular-nums text-[#6b7280]">
                  {ri + 1}
                </td>
                {Array.from({ length: w }, (_, ci) => {
                  const key = spanKey(ri, ci);
                  if (spans?.covered[key]) return null;
                  const s = spans?.at[key];
                  return (
                    <td
                      key={ci}
                      colSpan={s?.colSpan}
                      rowSpan={s?.rowSpan}
                      style={s ? { textAlign: s.align, verticalAlign: "middle" } : undefined}
                      className={cn("whitespace-pre-wrap border border-[#e5e7eb] px-2 py-1 align-top", !s && "max-w-[24rem]")}
                    >
                      {r[ci] ?? ""}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TextFile({ path, csv, zoom, onDownload }: { path: string; csv: boolean; zoom: number; onDownload: () => void }) {
  const [text, setText] = useState<string | null | "error">(null);
  useEffect(() => {
    let live = true;
    fileText(path).then(
      (t) => live && setText(t),
      () => live && setText("error"),
    );
    return () => {
      live = false;
    };
  }, [path]);
  if (text === null) return <Loading what="file" />;
  if (text === "error") return <Failed onDownload={onDownload} />;
  if (csv) {
    const { rows, totalRows } = parseCsv(text);
    return <Grid rows={rows} zoom={zoom} more={rowsNote(totalRows, rows.length)} header />;
  }
  return (
    <div className="px-3 py-4">
      <pre
        className="mx-auto max-w-[60rem] whitespace-pre-wrap break-words rounded-sm bg-white px-5 py-4 font-mono text-[#1f2937] shadow-[0_2px_10px_rgba(0,0,0,.4)]"
        style={{ fontSize: `${13 * zoom}px` }}
      >
        {text}
      </pre>
    </div>
  );
}

// ---------------------------------------------------------------------------

/**
 * Page 1 of a PDF on its file card, as Slack shows it (option B of the same
 * artifact). Drawn only when the card nears the screen and only for a PDF up
 * to 8 MB, so a long chat never fetches every file in it.
 */
export function PdfThumb({ attachment: a, onOpen }: { attachment: CommAttachment; onOpen: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"wait" | "ok" | "error">("wait");
  const show = previewKind(a.mime_type, a.file_name) === "pdf" && a.size_bytes <= THUMB_MAX_BYTES;

  useEffect(() => {
    const canvas = ref.current;
    if (!show || !canvas) return;
    let live = true;
    let doc: PdfDoc | null = null;
    const draw = () => {
      openPdf(a.storage_path)
        .then(async (d) => {
          doc = d;
          const page = await d.getPage(1);
          if (!live) return;
          const base = page.getViewport({ scale: 1 });
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const v = page.getViewport({ scale: (352 / base.width) * dpr });
          canvas.width = Math.floor(v.width);
          canvas.height = Math.floor(v.height);
          await page.render({ canvas, viewport: v }).promise;
          if (live) setState("ok");
        })
        .catch(() => live && setState("error"));
    };
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          io.disconnect();
          draw();
        }
      },
      { rootMargin: "300px 0px" },
    );
    io.observe(canvas);
    return () => {
      live = false;
      io.disconnect();
      void doc?.loadingTask.destroy();
    };
  }, [show, a.storage_path]);

  if (!show || state === "error") return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${a.file_name}`}
      className="block h-36 w-full overflow-hidden border-b border-border bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <canvas ref={ref} aria-hidden className={cn("w-full", state !== "ok" && "invisible")} />
    </button>
  );
}

const FIGURE = /^[-(]?[\d,.]+%?\)?$/;

/**
 * The top of an Excel sheet on its file card (user 2026-11-23, artifact "Pulse:
 * Excel Preview Like PDF", option A; what it may show is in `excelGlance`).
 * Fetched only when the card nears the screen. A file it cannot read, or one
 * with nothing visible, simply keeps the plain card.
 */
export function ExcelThumb({
  attachment: a,
  onOpen,
  onSheets,
}: {
  attachment: CommAttachment;
  onOpen: () => void;
  /** How many visible sheets the file has, for the card's second line. */
  onSheets: (attachmentId: string, sheets: number) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [glance, setGlance] = useState<SheetGlance | null>(null);
  const [failed, setFailed] = useState(false);
  const show = previewKind(a.mime_type, a.file_name) === "excel" && a.size_bytes <= EXCEL_THUMB_MAX_BYTES;
  const id = a.id;
  const path = a.storage_path;

  useEffect(() => {
    const el = ref.current;
    if (!show || !el) return;
    let live = true;
    const io = new IntersectionObserver(
      (es) => {
        if (!es.some((e) => e.isIntersecting)) return;
        io.disconnect();
        excelGlance(path)
          .then((g) => {
            if (!live) return;
            if (!g) return setFailed(true);
            setGlance(g);
            onSheets(id, g.sheets);
          })
          .catch(() => live && setFailed(true));
      },
      { rootMargin: "300px 0px" },
    );
    io.observe(el);
    return () => {
      live = false;
      io.disconnect();
    };
  }, [show, path, id, onSheets]);

  if (!show || failed) return null;
  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      aria-label={`Open ${a.file_name}`}
      className="block h-44 w-full overflow-hidden border-b border-border bg-surface-muted text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {/* Spans on a CSS grid: a real <table> may not sit inside a <button>, and a
          display:table-cell cannot span, which a merged cell has to. */}
      {glance && (
        <span
          aria-hidden
          className="grid w-full auto-rows-[1.5rem] border-l border-t border-border bg-surface text-[11px] text-foreground"
          style={{ gridTemplateColumns: `repeat(${glance.rows[0]?.length ?? 1}, minmax(0, auto))` }}
        >
          {glance.rows.flatMap((row, r) =>
            row.map((text, c) => {
              const key = spanKey(r, c);
              if (glance.spans.covered[key]) return null;
              const s = glance.spans.at[key];
              const right = s ? s.align === "right" : r > 0 && FIGURE.test(text);
              return (
                <span
                  key={key}
                  style={{ gridColumn: `${c + 1} / span ${s?.colSpan ?? 1}`, gridRow: `${r + 1} / span ${s?.rowSpan ?? 1}` }}
                  className={cn(
                    "flex min-w-0 items-center border-b border-r border-border px-1.5",
                    !s && "max-w-[8rem]",
                    r === 0 && "bg-[var(--table-head-bg)] font-semibold text-[var(--table-head-fg)]",
                    s?.align === "center" && "justify-center",
                    right && "justify-end tabular-nums",
                  )}
                >
                  <span className="truncate">{text}</span>{/* truncate-reveal: exempt -- a preview; tapping it opens the whole sheet */}
                </span>
              );
            }),
          )}
        </span>
      )}
    </button>
  );
}
