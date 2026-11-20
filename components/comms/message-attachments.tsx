"use client";

import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  ImageOff,
  Loader2,
  Maximize2,
  Play,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { attachmentDownloadUrl, attachmentLinks, type AttachmentLink } from "@/lib/comms/attachment-actions";
import { fileKind, isAudioMime, isImageMime, isOpenableMime, isVideoMime } from "@/lib/comms/attachments";
import type { CommAttachment } from "@/lib/comms/types";
import { cn } from "@/lib/utils";
import { fileSize } from "./message-body";

// ---------------------------------------------------------------------------
// Links, fetched in batches and only for images that scroll into view
// ---------------------------------------------------------------------------

/**
 * A short-lived signed link per image (10 min), requested ONLY when the image
 * nears the screen, and in one call for every image that did so within 40 ms.
 * Kept for 8 minutes, so scrolling back does not ask again. A conversation of
 * 500 photos therefore loads the few on screen — never all of them.
 */
type Cached = { link: AttachmentLink; at: number };
const cache = new Map<string, Cached>();
const waiting = new Map<string, ((l: AttachmentLink | null) => void)[]>();
let timer: ReturnType<typeof setTimeout> | null = null;
const TTL = 8 * 60 * 1000;

function linkFor(path: string): Promise<AttachmentLink | null> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.link);
  return new Promise((resolve) => {
    waiting.set(path, [...(waiting.get(path) ?? []), resolve]);
    if (!timer) {
      timer = setTimeout(() => {
        timer = null;
        const batch = new Map(waiting);
        waiting.clear();
        void attachmentLinks(Array.from(batch.keys())).then((r) => {
          const got = new Map(r.ok ? r.links.map((l) => [l.path, l] as const) : []);
          for (const [p, fns] of batch) {
            const l = got.get(p) ?? null;
            if (l?.url) cache.set(p, { link: l, at: Date.now() });
            for (const fn of fns) fn(l);
          }
        });
      }, 40);
    }
  });
}

// ---------------------------------------------------------------------------

/**
 * A message's attachments (0737, shown properly since 0761): images as
 * thumbnails, everything else as a file card. Every link is signed for the
 * VIEWER by storage's read policy — a file in a conversation they cannot read
 * yields no link, whatever this component asks for.
 */
export function MessageAttachments({
  attachments,
  onOpenFile,
}: {
  attachments: CommAttachment[];
  onOpenFile: (a: CommAttachment) => void;
}) {
  const toast = useToast();
  // The viewer shows ONE of the message's photos and steps through the rest
  // (‹ ›, ← →, the filmstrip), so "+3" opens straight onto the hidden ones.
  const [previewAt, setPreviewAt] = useState<number | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [folded, setFolded] = useState(false);
  const images = attachments.filter((a) => isImageMime(a.mime_type));
  const preview = previewAt === null ? null : (images[previewAt] ?? null);
  const step = (by: number) =>
    setPreviewAt((i) => (i === null || images.length < 2 ? i : (i + by + images.length) % images.length));
  // 0776: video and audio play in the chat (📎 Photos & videos · Audio).
  const media = attachments.filter((a) => isVideoMime(a.mime_type) || isAudioMime(a.mime_type));
  const files = attachments.filter((a) => !isImageMime(a.mime_type) && !isVideoMime(a.mime_type) && !isAudioMime(a.mime_type));

  async function download(a: CommAttachment) {
    setDownloading(a.id);
    const r = await attachmentDownloadUrl(a.storage_path, a.file_name);
    setDownloading(null);
    if (!r.ok) {
      toast.error(r.error);
      return;
    }
    // A same-tab navigation to an attachment-disposition link downloads
    // without leaving the conversation.
    window.location.assign(r.url);
  }

  /** Every photo, one after another — a short gap so the browser takes each. */
  async function downloadAll() {
    setDownloadingAll(true);
    for (const a of images) {
      const r = await attachmentDownloadUrl(a.storage_path, a.file_name);
      if (!r.ok) {
        toast.error(r.error);
        continue;
      }
      const link = document.createElement("a");
      link.href = r.url;
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      link.remove();
      await new Promise((done) => setTimeout(done, 400));
    }
    setDownloadingAll(false);
  }

  // COMPACT PHOTOS, LIKE SLACK (user 2026-11-20, artifact "Pulse – Compact
  // photo gallery": "evlo image potalum compacted aa irukkanum"). One photo
  // keeps its own size. Two or more become ONE strip of at most four tiles of
  // one height (220 × 160, cropped), the fourth saying "+N" past four — so six
  // photos are as tall as two. On a narrow chat it is a 2 × 2 grid. A header
  // line folds the strip ("6 photos ▾") and downloads them all.
  const extra = images.length - 4;
  const ctl =
    "inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";

  return (
    <div className="mt-1 space-y-2">
      {images.length === 1 && <Thumb attachment={images[0]} onOpen={() => setPreviewAt(0)} />}
      {images.length > 1 && (
        <div className="@container/photos">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <button type="button" onClick={() => setFolded((f) => !f)} aria-expanded={!folded} className={ctl}>
              {images.length} photos
              {folded ? <ChevronRight className="h-3.5 w-3.5" aria-hidden /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden />}
            </button>
            <span aria-hidden className="h-3.5 w-px bg-border" />
            <button type="button" onClick={() => void downloadAll()} disabled={downloadingAll} className={ctl}>
              {downloadingAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Download className="h-3.5 w-3.5" aria-hidden />}
              Download all
            </button>
          </div>
          {!folded && (
            <ul
              aria-label="Images"
              className="mt-1.5 grid w-full max-w-[20rem] grid-cols-2 gap-1 @[36rem]/photos:flex @[36rem]/photos:max-w-none @[36rem]/photos:gap-2"
            >
              {images.slice(0, 4).map((a, i) => (
                <li
                  key={a.id}
                  className="relative h-[9.5rem] @[36rem]/photos:h-40 @[36rem]/photos:min-w-0 @[36rem]/photos:max-w-[220px] @[36rem]/photos:flex-1"
                >
                  <Thumb
                    attachment={a}
                    tile
                    label={i === 3 && extra > 0 ? `Open photos 4 to ${images.length}, ${extra} more` : undefined}
                    onOpen={() => setPreviewAt(i)}
                  />
                  {i === 3 && extra > 0 && (
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg bg-black/60 text-2xl font-semibold text-white"
                    >
                      +{extra}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {media.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Video and audio">
          {media.map((a) => (
            <li key={a.id}>
              <MediaPlayer attachment={a} />
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Files">
          {files.map((a) => (
            <li
              key={a.id}
              className="flex w-full max-w-[22rem] items-center gap-2 rounded-md border border-border bg-surface px-2.5 py-2 text-xs"
            >
              <FileText className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block break-all font-medium text-foreground">{a.file_name}</span>
                <span className="block text-muted-foreground">
                  {fileKind(a.mime_type, a.file_name)} · {fileSize(a.size_bytes)}
                </span>
              </span>
              {isOpenableMime(a.mime_type) && (
                <button
                  type="button"
                  onClick={() => onOpenFile(a)}
                  aria-label={`Open ${a.file_name}`}
                  title="Open in a new tab"
                  className="rounded p-2 text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:hover)]:p-1"
                >
                  <ExternalLink className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void download(a)}
                disabled={downloading === a.id}
                aria-label={`Download ${a.file_name}`}
                title="Download"
                className="rounded p-2 text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:hover)]:p-1"
              >
                {downloading === a.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              </button>
            </li>
          ))}
        </ul>
      )}

      <Sheet
        open={!!preview}
        onClose={() => setPreviewAt(null)}
        title={preview?.file_name ?? "Image"}
        size="md"
        alignToPane
        footer={
          preview ? (
            <div className="flex items-center justify-end gap-2">
              <Button variant="outline" onClick={() => setPreviewAt(null)}>
                Close
              </Button>
              <Button onClick={() => void download(preview)} disabled={downloading === preview.id}>
                <Download className="h-4 w-4" /> Download
              </Button>
            </div>
          ) : null
        }
      >
        {preview && previewAt !== null && (
          <div className="flex flex-col gap-3">
            {images.length > 1 && (
              <div className="flex items-center justify-center gap-2">
                <Button variant="outline" size="icon" onClick={() => step(-1)} aria-label="Previous photo" title="Previous (←)">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="w-16 text-center text-sm tabular-nums text-muted-foreground" aria-live="polite">
                  {previewAt + 1} / {images.length}
                </span>
                <Button variant="outline" size="icon" onClick={() => step(1)} aria-label="Next photo" title="Next (→)">
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            )}
            <FullImage key={preview.id} attachment={preview} onStep={images.length > 1 ? step : undefined} />
            {images.length > 1 && (
              <ul aria-label="All photos" className="flex flex-wrap justify-center gap-1.5">
                {images.map((a, i) => (
                  <li
                    key={a.id}
                    aria-current={i === previewAt ? "true" : undefined}
                    className={cn(
                      "h-12 w-16 rounded-lg ring-offset-2 ring-offset-surface",
                      i === previewAt ? "ring-2 ring-primary" : "opacity-60 hover:opacity-100",
                    )}
                  >
                    <Thumb attachment={a} tile label={`Show photo ${i + 1} of ${images.length}`} onOpen={() => setPreviewAt(i)} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Sheet>
    </div>
  );
}

/** A thumbnail: nothing is requested until it is near the screen. */
function Thumb({
  attachment: a,
  onOpen,
  tile = false,
  label,
}: {
  attachment: CommAttachment;
  onOpen: () => void;
  /** Fill the parent box, photo cropped to it (the gallery strip, the filmstrip). */
  tile?: boolean;
  label?: string;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [link, setLink] = useState<AttachmentLink | null>(null);
  const [state, setState] = useState<"idle" | "thumb" | "full" | "failed">("idle");
  // The photo has drawn: from here the frame IS the photo (below).
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let live = true;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        void linkFor(a.storage_path).then((l) => {
          if (!live) return;
          setLink(l);
          setState(l?.thumb ? "thumb" : l?.url ? "full" : "failed");
        });
      },
      { rootMargin: "200px" },
    );
    io.observe(el);
    return () => {
      live = false;
      io.disconnect();
    };
  }, [a.storage_path]);

  const src = state === "thumb" ? link?.thumb : state === "full" ? link?.url : null;
  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      aria-label={label ?? `Preview ${a.file_name}, ${fileSize(a.size_bytes)}`}
      title={a.file_name}
      // A PHOTO AT ITS OWN SIZE (user 2026-11-20, artifact "Pulse – Photo at its
      // own size": "image enna size la irukko antha size la mattum, extra empty
      // space vendam"). No fixed 224×160 grey box any more: the button shrinks
      // to the image, which keeps its shape inside 280 × 320 (the message's
      // width on a phone) and is never stretched past its own size. Until it
      // has drawn, a small shimmer holds the place; then nothing is around it.
      className={cn(
        "relative block max-w-full overflow-hidden rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        tile && "flex h-full w-full cursor-zoom-in items-center justify-center border border-border bg-surface-muted",
        !tile && !loaded && "flex h-28 w-40 items-center justify-center bg-surface-muted",
        !loaded && state !== "failed" && "animate-pulse",
      )}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed storage link; next/image would proxy and cache a private file
        <img
          src={src}
          alt={a.file_name}
          // Not `loading="lazy"`: the observer above already waits for the
          // screen, and a lazy image kept hidden at 0×0 may never be fetched.
          decoding="async"
          className={cn(
            tile ? "block h-full w-full object-cover" : "block h-auto max-h-80 w-auto max-w-[min(280px,100%)]",
            !loaded && "absolute h-0 w-0 opacity-0",
          )}
          onLoad={() => setLoaded(true)}
          // No thumbnail service on this project → the original; the original
          // failing too → the fallback below. Never a broken-image icon.
          onError={() => {
            setLoaded(false);
            setState((s) => (s === "thumb" && link?.url ? "full" : "failed"));
          }}
        />
      ) : state === "failed" ? (
        <span className="flex flex-col items-center gap-1 px-2 text-center text-xs text-muted-foreground">
          <ImageOff className="h-5 w-5" aria-hidden />
          <span className="break-all">{a.file_name}</span>
        </span>
      ) : (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden />
      )}
    </button>
  );
}

/** Zoom steps for the preview: Fit (1) up to 5×. */
const ZOOMS = [1, 1.5, 2, 3, 4, 5];

/**
 * The original, scaled to fit, aspect ratio kept — and ZOOMABLE (user
 * 2026-11-16, a phone screenshot too small to read: "zoom in zoom out aaga
 * mattikuthu"). − / + / Fit buttons, Ctrl + mouse wheel, double-click to
 * toggle 2× and Fit, the + / − / 0 keys, and a two-finger pinch on a phone.
 * Zoomed in, the picture scrolls and can be dragged with the mouse or a finger.
 */
function FullImage({ attachment: a, onStep }: { attachment: CommAttachment; onStep?: (by: number) => void }) {
  const [link, setLink] = useState<AttachmentLink | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(1);
  // The picture's width at Fit, measured once it has loaded.
  const [fitW, setFitW] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  useEffect(() => {
    let live = true;
    void linkFor(a.storage_path).then((l) => live && setLink(l));
    return () => {
      live = false;
    };
  }, [a.storage_path]);

  /** Change the zoom, keeping the middle of what is on screen in the middle. */
  function zoomTo(next: number) {
    const z = Math.min(ZOOMS[ZOOMS.length - 1], Math.max(1, next));
    const box = boxRef.current;
    if (!box || z === zoom) return;
    if (fitW === null && imgRef.current) setFitW(imgRef.current.clientWidth);
    const cx = (box.scrollLeft + box.clientWidth / 2) / box.scrollWidth;
    const cy = (box.scrollTop + box.clientHeight / 2) / box.scrollHeight;
    setZoom(z);
    requestAnimationFrame(() => {
      box.scrollLeft = cx * box.scrollWidth - box.clientWidth / 2;
      box.scrollTop = cy * box.scrollHeight - box.clientHeight / 2;
    });
  }
  const stepIn = () => zoomTo(ZOOMS.find((s) => s > zoom) ?? zoom);
  const stepOut = () => zoomTo([...ZOOMS].reverse().find((s) => s < zoom) ?? 1);

  // Ctrl + wheel zooms (a plain wheel still scrolls). Native listener: React's
  // wheel handler is passive and cannot stop the browser zooming the page.
  const zoomRef = useRef({ stepIn, stepOut, zoomTo, zoom });
  useEffect(() => {
    zoomRef.current = { stepIn, stepOut, zoomTo, zoom };
  });
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (e.deltaY < 0) zoomRef.current.stepIn();
      else zoomRef.current.stepOut();
    };
    // Two-finger pinch on a phone. Touch events, not pointer events: once the
    // browser starts a one-finger pan it cancels that pointer, so a pinch begun
    // a moment after a scroll would never be seen.
    let pinch: { dist: number; zoom: number } | null = null;
    const gap = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) pinch = { dist: gap(e.touches), zoom: zoomRef.current.zoom };
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      zoomRef.current.zoomTo(pinch.zoom * (gap(e.touches) / pinch.dist));
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinch = null;
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    box.addEventListener("touchstart", onTouchStart, { passive: true });
    box.addEventListener("touchmove", onTouchMove, { passive: false });
    box.addEventListener("touchend", onTouchEnd);
    box.addEventListener("touchcancel", onTouchEnd);
    return () => {
      box.removeEventListener("wheel", onWheel);
      box.removeEventListener("touchstart", onTouchStart);
      box.removeEventListener("touchmove", onTouchMove);
      box.removeEventListener("touchend", onTouchEnd);
      box.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [link, failed]);

  if (link === undefined) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading the image…
      </p>
    );
  }
  if (!link?.url || failed) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="alert">
        <ImageOff className="h-4 w-4" /> The image could not be shown. Download it instead.
      </p>
    );
  }
  const zoomed = zoom > 1 && fitW !== null;
  return (
    <div className="flex flex-col gap-2">
      <div role="toolbar" aria-label="Zoom" className="flex items-center justify-center gap-1.5">
        <Button variant="outline" size="icon" onClick={stepOut} disabled={zoom <= 1} aria-label="Zoom out" title="Zoom out (−)">
          <ZoomOut className="h-4 w-4" />
        </Button>
        <span className="w-14 text-center text-sm tabular-nums text-muted-foreground" aria-live="polite">
          {Math.round(zoom * 100)}%
        </span>
        <Button
          variant="outline"
          size="icon"
          onClick={stepIn}
          disabled={zoom >= ZOOMS[ZOOMS.length - 1]}
          aria-label="Zoom in"
          title="Zoom in (+)"
        >
          <ZoomIn className="h-4 w-4" />
        </Button>
        <Button variant="outline" onClick={() => zoomTo(1)} disabled={zoom === 1} title="Fit to the window (0)">
          <Maximize2 className="h-4 w-4" /> Fit
        </Button>
      </div>
      <div
        ref={boxRef}
        tabIndex={0}
        aria-label={`${a.file_name}. Plus and minus keys zoom, 0 fits.`}
        className={cn(
          "flex max-h-[70vh] touch-pan-x touch-pan-y overflow-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          zoomed ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in",
        )}
        onKeyDown={(e) => {
          if (e.key === "+" || e.key === "=") stepIn();
          else if (e.key === "-" || e.key === "_") stepOut();
          else if (e.key === "0") zoomTo(1);
          // ← → step to the message's other photos — only at Fit, since a
          // zoomed picture uses the arrows to scroll.
          else if (onStep && zoom === 1 && e.key === "ArrowLeft") onStep(-1);
          else if (onStep && zoom === 1 && e.key === "ArrowRight") onStep(1);
          else return;
          e.preventDefault();
        }}
        onDoubleClick={() => zoomTo(zoom > 1 ? 1 : 2)}
        onPointerDown={(e) => {
          if (!zoomed || e.pointerType === "touch") return; // a finger scrolls natively
          const box = e.currentTarget;
          drag.current = { x: e.clientX, y: e.clientY, left: box.scrollLeft, top: box.scrollTop };
          box.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          e.currentTarget.scrollLeft = d.left - (e.clientX - d.x);
          e.currentTarget.scrollTop = d.top - (e.clientY - d.y);
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed storage link (see Thumb) */}
        <img
          ref={imgRef}
          src={link.url}
          alt={a.file_name}
          draggable={false}
          onLoad={(e) => setFitW(e.currentTarget.clientWidth)}
          onError={() => setFailed(true)}
          className={cn("m-auto select-none object-contain", !zoomed && "max-h-[70vh] w-auto max-w-full")}
          style={zoomed ? { width: fitW * zoom, maxWidth: "none", maxHeight: "none" } : undefined}
        />
      </div>
    </div>
  );
}


/**
 * A video or a voice note / audio file (0776). Nothing is fetched until Play:
 * the signed link is asked for then (the same batched, cached `linkFor` the
 * thumbnails use) and the browser's own player takes over — so a chat full of
 * clips costs nothing until one is played.
 */
function MediaPlayer({ attachment: a }: { attachment: CommAttachment }) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const video = isVideoMime(a.mime_type);

  async function play() {
    setState("loading");
    const l = await linkFor(a.storage_path);
    if (l?.url) {
      setUrl(l.url);
      setState("idle");
    } else {
      setState("failed");
    }
  }

  if (url) {
    return video ? (
      // A chat clip has no caption track to offer; the file name is its label.
      <video src={url} controls autoPlay playsInline aria-label={a.file_name} className="max-h-80 w-full max-w-[22rem] rounded-lg bg-black" />
    ) : (
      <audio src={url} controls autoPlay aria-label={a.file_name} className="w-full max-w-[22rem]" />
    );
  }
  return (
    <button
      type="button"
      onClick={() => void play()}
      disabled={state === "loading"}
      aria-label={`Play ${a.file_name}`}
      className="flex w-full max-w-[22rem] items-center gap-2.5 rounded-lg border border-border bg-surface px-2.5 py-2 text-left text-xs hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span
        aria-hidden
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white ${video ? "bg-[#007bfc]" : "bg-[#ff7f2a]"}`}
      >
        {state === "loading" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block break-all font-medium text-heading">{a.file_name}</span>
        <span className="block text-[#667085] dark:text-[#9aa3b5]">
          {state === "failed" ? "Could not be loaded. Try again." : `${video ? "Video" : "Audio"} · ${fileSize(a.size_bytes)}`}
        </span>
      </span>
    </button>
  );
}
