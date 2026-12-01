"use client";

import { type KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  ImageOff,
  Loader2,
  Minus,
  Play,
  Plus,
  RotateCw,
  Share2,
  X,
} from "lucide-react";
import { useToast } from "@/components/ui/toast";
import { attachmentDownloadUrl, attachmentLinks, type AttachmentLink } from "@/lib/comms/attachment-actions";
import { prepareForShare, shareAttachment, useCanShareFiles } from "@/lib/comms/share-file";
import { fileKind, isAudioMime, isImageMime, isOpenableMime, isVideoMime } from "@/lib/comms/attachments";
import { LINK_FRESH_MS, type CommAttachment } from "@/lib/comms/types";
import { useModalGuard } from "@/lib/reload-guard";
import { cn } from "@/lib/utils";
import { fileSize } from "./message-body";
import { ExcelThumb, FileViewer, PdfThumb, canPreview } from "./file-viewer";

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
// A path whose batch has been SENT and not answered: a second ask joins it.
const inflight = new Map<string, Promise<AttachmentLink | null>>();
let timer: ReturnType<typeof setTimeout> | null = null;
// The server hands a link out with at least an hour of life left (attachment-links.ts).
const TTL = LINK_FRESH_MS;

/**
 * A LINK THE PAGE ALREADY CARRIED, KNOWN TO EVERYONE AT ONCE (2026-12-01). A thumbnail that
 * arrived with its link puts it here, so the photo viewer and the next/previous preload read
 * it synchronously: no 40 ms batch window and no server round trip before the first pixel.
 */
function rememberLink(link: AttachmentLink, at: number) {
  if (!link.url || Date.now() - at >= TTL) return;
  const hit = cache.get(link.path);
  if (!hit || hit.at < at) cache.set(link.path, { link, at });
}
/** The link for `path` if one is already in hand — never a request. */
function linkNow(path: string): AttachmentLink | null {
  const hit = cache.get(path);
  return hit && Date.now() - hit.at < TTL ? hit.link : null;
}
/** A page link, if it came with the message and is still fresh. */
function pageLinkOf(a: CommAttachment): AttachmentLink | null {
  return a.links?.url && Date.now() - a.links.at < LINK_FRESH_MS
    ? { path: a.storage_path, url: a.links.url, thumb: a.links.thumb }
    : null;
}

/**
 * START THE FULL PHOTO BEFORE IT IS ASKED FOR (2026-12-01). The original is fetched into the
 * browser's cache the moment a pointer rests on a thumbnail (or a finger presses it), and the
 * photos either side of the one in the viewer are fetched while it is being looked at — so a
 * click or an arrow lands on a photo that is already there. Each URL once per tab.
 */
const warmed = new Set<string>();
function warmImage(url: string | null | undefined) {
  if (!url || warmed.has(url) || typeof Image === "undefined") return;
  warmed.add(url);
  const img = new Image();
  img.decoding = "async";
  img.src = url;
}
// attachmentLinks signs at most 60 paths a call (it slices the rest off), so a
// bigger batch goes as several calls side by side, never as one cut-short call.
const PER_CALL = 60;

/*
 * SIGNED ON OPEN, DOWNLOADED ON SIGHT (2026-11-30, user: "check the speed and the
 * file while loading … in mobile it's taking much to load"). Measured on a chat with
 * 14 photos: scrolling it sent 19 separate link calls, 0.3–0.8 s each, and every
 * photo waited for its own before it could start downloading. Thumbnails now ask for
 * their link when they MOUNT — every attachment of the loaded page lands in the same
 * 40 ms window, so a chat opens with ONE call (two past 60 files) — while the photo
 * itself is still fetched only when it nears the screen. A signed link costs no
 * download; only the photo does.
 */
function linkFor(path: string): Promise<AttachmentLink | null> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.link);
  const pending = inflight.get(path);
  if (pending) return pending;
  return new Promise((resolve) => {
    waiting.set(path, [...(waiting.get(path) ?? []), resolve]);
    if (!timer) {
      timer = setTimeout(() => {
        timer = null;
        const batch = new Map(waiting);
        waiting.clear();
        const keys = Array.from(batch.keys());
        const calls: Promise<void>[] = [];
        for (let i = 0; i < keys.length; i += PER_CALL) {
          const chunk = keys.slice(i, i + PER_CALL);
          // A failed call (offline) answers "no link": the thumbnail shows its fallback, never hangs.
          const answer = attachmentLinks(chunk)
            .then((r) => new Map(r.ok ? r.links.map((l) => [l.path, l] as const) : []))
            .catch(() => new Map<string, AttachmentLink>());
          for (const p of chunk) inflight.set(p, answer.then((got) => got.get(p) ?? null));
          calls.push(
            answer.then((got) => {
              for (const p of chunk) {
                inflight.delete(p);
                const l = got.get(p) ?? null;
                if (l?.url) cache.set(p, { link: l, at: Date.now() });
                for (const fn of batch.get(p) ?? []) fn(l);
              }
            }),
          );
        }
        void Promise.all(calls);
      }, 40);
    }
  });
}

/** The original file's link, through the same batch the thumbnails use. */
const originalLink = async (path: string) => (await linkFor(path))?.url ?? null;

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
  // (the ← → arrows, the keys, a swipe), so "+3" opens straight onto the hidden ones.
  const [previewAt, setPreviewAt] = useState<number | null>(null);
  const [sheetCounts, setSheetCounts] = useState<Record<string, number>>({});
  const noteSheets = useCallback((id: string, sheets: number) => {
    setSheetCounts((p) => (p[id] === sheets ? p : { ...p, [id]: sheets }));
  }, []);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [folded, setFolded] = useState(false);
  const [sharing, setSharing] = useState<string | null>(null);
  // The file open in the viewer (file-viewer.tsx): PDF, Word, Excel, CSV, TXT
  // read inside Pulse without downloading (artifact "Pulse – Open files without
  // downloading", option C).
  const [fileOpen, setFileOpen] = useState<CommAttachment | null>(null);
  const canShare = useCanShareFiles();
  // The file the browser refused to share on the first tap: its icon turns
  // green and the next tap shares it from memory (lib/comms/share-file.ts).
  const [shareReady, setShareReady] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Small files are fetched once the message has stayed on screen for half a
  // second, so scrolling quickly past a long chat downloads nothing.
  useEffect(() => {
    const el = rootRef.current;
    if (!canShare || !el) return;
    let dwell: ReturnType<typeof setTimeout> | undefined;
    const seen = new IntersectionObserver(([entry]) => {
      clearTimeout(dwell);
      if (!entry?.isIntersecting) return;
      dwell = setTimeout(() => {
        prepareForShare(attachments, originalLink);
        seen.disconnect();
      }, 500);
    });
    seen.observe(el);
    return () => {
      clearTimeout(dwell);
      seen.disconnect();
    };
  }, [canShare, attachments]);
  const images = attachments.filter((a) => isImageMime(a.mime_type));
  const preview = previewAt === null ? null : (images[previewAt] ?? null);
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

  /** Hand the file to another app through the phone's share sheet (lib/comms/share-file.ts). */
  async function share(a: CommAttachment) {
    setSharing(a.id);
    const r = await shareAttachment(a, attachmentDownloadUrl);
    setSharing(null);
    setShareReady(!r.ok && r.again ? a.id : null);
    if (r.ok || r.again) return;
    if (r.notice) toast.toast(r.notice, "info");
    else if (r.error) toast.error(r.error);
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
    <div ref={rootRef} className="mt-1 space-y-2">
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
              className="w-full max-w-[22rem] overflow-hidden rounded-md border border-border bg-surface text-xs"
            >
              {canPreview(a) && <PdfThumb attachment={a} onOpen={() => setFileOpen(a)} />}
              {canPreview(a) && <ExcelThumb attachment={a} onOpen={() => setFileOpen(a)} onSheets={noteSheets} />}
              <div className="flex items-center gap-2 px-2.5 py-2">
              <FileText className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
              {canPreview(a) ? (
                // Tapping the card opens the file inside Pulse.
                <button
                  type="button"
                  onClick={() => setFileOpen(a)}
                  aria-label={`Open ${a.file_name}`}
                  title="Open"
                  className="min-w-0 flex-1 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="block break-all font-medium text-foreground hover:underline">{a.file_name}</span>
                  <span className="block text-muted-foreground">
                    {fileKind(a.mime_type, a.file_name)} · {fileSize(a.size_bytes)}
                    {(sheetCounts[a.id] ?? 0) > 1 && ` · ${sheetCounts[a.id]} sheets`}
                  </span>
                </button>
              ) : (
              <span className="min-w-0 flex-1">
                <span className="block break-all font-medium text-foreground">{a.file_name}</span>
                <span className="block text-muted-foreground">
                  {fileKind(a.mime_type, a.file_name)} · {fileSize(a.size_bytes)}
                </span>
              </span>
              )}
              {isOpenableMime(a.mime_type) && !canPreview(a) && (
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
              {canShare && (
                <button
                  type="button"
                  onClick={() => void share(a)}
                  disabled={sharing === a.id}
                  aria-label={shareReady === a.id ? `${a.file_name} is ready, share it` : `Share ${a.file_name}`}
                  title="Share to another app"
                  className={cn(
                    "rounded p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:hover)]:p-1",
                    shareReady === a.id
                      ? "bg-success-solid text-white hover:bg-success-solid-hover"
                      : "text-muted-foreground hover:bg-surface-muted hover:text-foreground",
                  )}
                >
                  {sharing === a.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />}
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
              </div>
            </li>
          ))}
        </ul>
      )}

      {fileOpen && (
        <FileViewer
          attachment={fileOpen}
          onClose={() => setFileOpen(null)}
          onDownload={(a) => void download(a)}
          downloading={downloading === fileOpen.id}
          onShare={canShare ? (a) => void share(a) : undefined}
          sharing={sharing === fileOpen.id}
          shareReady={shareReady === fileOpen.id}
          onOpenTab={isOpenableMime(fileOpen.mime_type) ? onOpenFile : undefined}
        />
      )}
      {preview && previewAt !== null && (
        <PhotoViewer
          images={images}
          index={previewAt}
          onIndex={setPreviewAt}
          onClose={() => setPreviewAt(null)}
          onDownload={(a) => void download(a)}
          downloading={downloading === preview.id}
          onShare={canShare ? (a) => void share(a) : undefined}
          sharing={sharing === preview.id}
          shareReady={shareReady === preview.id}
        />
      )}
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
  /* THE LINK THAT CAME WITH THE PAGE (2026-11-30, user: "the file first shows loading,
     then only it loads"). The message loader signs a chat page's photos with the page
     (lib/comms/attachment-links.ts), so a photo near the screen starts downloading at once —
     no link request, no extra wait behind the grey placeholder. Taken only while fresh
     (LINK_FRESH_MS): a page held in memory longer asks again, as before. Read once, when
     the thumbnail first draws. */
  const [pageLink] = useState<AttachmentLink | null>(() => pageLinkOf(a));
  // Shared with the viewer and the neighbour preload (see rememberLink).
  useEffect(() => {
    if (pageLink && a.links) rememberLink(pageLink, a.links.at);
  }, [pageLink, a.links]);
  /* THE PHOTO'S OWN SHAPE BEFORE IT ARRIVES (2026-12-01). The 24 px preview is cut with
     `resize: contain`, so its width : height IS the photo's. Read off it, the frame takes the
     photo's exact shape at once — no 160 × 112 box that jumps to the real size and shoves the
     chat down when the photo lands. */
  const [ratio, setRatio] = useState<number | null>(null);
  // A page link that failed to load (expired, a clock out by minutes) is asked for afresh ONCE.
  const askedAgain = useRef(false);
  // With a page link the <img> is in the FIRST render — the server's HTML — so the browser
  // starts the download while it parses the page, before any script has run.
  const [link, setLink] = useState<AttachmentLink | null>(pageLink);
  const [state, setState] = useState<"idle" | "thumb" | "full" | "failed">(() =>
    pageLink ? (pageLink.thumb ? "thumb" : "full") : "idle",
  );
  // The photo has drawn: from here the frame IS the photo (below).
  const [loaded, setLoaded] = useState(false);
  // A photo that finished BEFORE the page's script started fired its load event to nobody;
  // read it off the element once the script is running, or it would stay invisible.
  const imgRef = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth > 0) setLoaded(true);
  }, []);

  // No page link: sign now, with every other attachment on the page (one call) — see linkFor.
  useEffect(() => {
    if (!pageLink) void linkFor(a.storage_path);
  }, [a.storage_path, pageLink]);

  useEffect(() => {
    // A page link needs no observer: the browser's own lazy loading fetches it (below).
    if (pageLink) return;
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
  }, [a.storage_path, pageLink]);

  const src = state === "thumb" ? link?.thumb : state === "full" ? link?.url : null;
  // The 24 px blur that came IN the page (lib/comms/photo-preview.ts): on screen with the text.
  const preview = a.links?.preview ?? null;
  // The frame while the photo is on its way: the photo's own shape inside 280 × 320, the
  // box the drawn photo itself keeps to (`max-w-[min(280px,100%)] max-h-80`).
  const shaped =
    !tile && !loaded && ratio
      ? { width: Math.min(280, 320 * ratio), aspectRatio: String(ratio), maxWidth: "100%" }
      : undefined;
  const warmFull = () => warmImage(link?.url);
  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      onPointerEnter={warmFull}
      onPointerDown={warmFull}
      onFocus={warmFull}
      style={shaped}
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
        /* NO GREY BOX WHILE A PHOTO LOADS (2026-11-30, user: "again one grey shade is
           appearing … after only the file is loading"). The frame used to be a pulsing grey
           block until the photo drew. It now holds its place EMPTY and the photo fades in;
           the grey is kept only for the "could not load" fallback, where it frames the icon. */
        tile && "flex h-full w-full cursor-zoom-in items-center justify-center border border-border",
        !tile && !loaded && !shaped && "flex h-28 w-40 items-center justify-center",
        !tile && !loaded && shaped && "flex items-center justify-center",
        state === "failed" && "bg-surface-muted",
      )}
    >
      {preview && !loaded && state !== "failed" && (
        /* THE PHOTO, BLURRED, WITH THE TEXT (2026-11-30, user: "the text appears — the same,
           the file also needs to"). Drawn from the page itself, no download; the sharp photo
           fades in over it and this goes once that has drawn. */
        // eslint-disable-next-line @next/next/no-img-element -- an inline data URI, nothing to optimise
        <img
          src={preview}
          alt=""
          aria-hidden
          onLoad={(e) => {
            const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
            if (w > 0 && h > 0) setRatio(w / h);
          }}
          className="absolute inset-0 h-full w-full scale-110 object-cover blur-md"
        />
      )}
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed storage link; next/image would proxy and cache a private file
        <img
          ref={imgRef}
          src={src}
          alt={a.file_name}
          // A page link is in the first HTML, so the BROWSER waits for the screen
          // (`lazy`). While loading it fills the frame invisibly — not 0×0, which a lazy
          // image would never fetch — and fades in once it has drawn.
          loading={pageLink ? "lazy" : undefined}
          decoding="async"
          className={cn(
            tile ? "block h-full w-full object-cover" : "block h-auto max-h-80 w-auto max-w-[min(280px,100%)]",
            "transition-opacity duration-200",
            !loaded && "absolute inset-0 h-full w-full object-cover opacity-0",
          )}
          onLoad={() => setLoaded(true)}
          // No thumbnail service on this project → the original; the original
          // failing too → the fallback below. Never a broken-image icon.
          onError={() => {
            setLoaded(false);
            if (link === pageLink && pageLink && !askedAgain.current) {
              askedAgain.current = true;
              void linkFor(a.storage_path).then((l) => {
                setLink(l);
                setState(l?.thumb ? "thumb" : l?.url ? "full" : "failed");
              });
              return;
            }
            setState((s) => (s === "thumb" && link?.url ? "full" : "failed"));
          }}
        />
      ) : state === "failed" ? (
        <span className="flex flex-col items-center gap-1 px-2 text-center text-xs text-muted-foreground">
          <ImageOff className="h-5 w-5" aria-hidden />
          <span className="break-all">{a.file_name}</span>
        </span>
      ) : null}
    </button>
  );
}

/** Zoom steps for − / +: Fit (1) up to 5×. The slider moves in 10% steps between. */
const ZOOMS = [1, 1.5, 2, 3, 4, 5];
const MAX_ZOOM = ZOOMS[ZOOMS.length - 1];

/**
 * THE PHOTO VIEWER, SLACK STYLE (user 2026-11-20, artifact "Pulse – Compact
 * photo gallery", boards "Slack-style viewer" / "Rotated and zoomed" / "Phone":
 * "rotate option and next arrow, slack la irukka mari zoom"). A dark full-screen
 * layer: the photo in the middle with round ← → arrows on its sides, and a bar
 * beneath with ↻ Rotate (90° a press, R) and a − slider + zoom (100–500%), then
 * Download and Open original. Replaces the white Sheet and its filmstrip.
 *
 * Keys: ← → next photo (at Fit — zoomed, the picture scrolls), R rotates,
 * + / − / 0 zoom, Esc closes. Mouse: Ctrl + wheel zooms, double-click toggles
 * 2× and Fit, drag moves a zoomed picture. Phone: swipe for the next photo,
 * two-finger pinch zooms.
 *
 * Hand-rolled rather than a `Sheet` because the viewer is chrome-less and
 * dark; so it registers with the reload guard itself (`useModalGuard`) and
 * consumes its own Escape with preventDefault, or the app's Escape ladder would
 * also leave the page.
 */
export function PhotoViewer({
  images,
  index,
  onIndex,
  onClose,
  onDownload,
  downloading,
  onShare,
  sharing = false,
  shareReady = false,
}: {
  images: CommAttachment[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  onDownload: (a: CommAttachment) => void;
  downloading: boolean;
  /** Absent where the browser cannot share a file. */
  onShare?: (a: CommAttachment) => void;
  sharing?: boolean;
  /** The browser refused the first tap: the icon turns green for the next one. */
  shareReady?: boolean;
}) {
  const a = images[index];
  const many = images.length > 1;
  useModalGuard(true);

  /* NO GREY "LOADING THE PHOTO…" (2026-12-01, user: "we can see one gray screen for the
     photo loading"). The viewer used to open on an empty dark layer, ask for a link it
     usually already had, then hold the original invisible until every byte had arrived.
     Now, in order, with nothing waited for:
       1. the link the page carried (or one already in memory) is used at once — `linkNow`;
       2. the thumbnail — already in the browser's cache, the chat just drew it — is shown
          straight away at the full fitted size, over the 24 px blur if even that is missing;
       3. the original sharpens in over it when it has decoded (often already cached: the
          thumbnail started it on hover, `warmImage`);
       4. the photos either side are fetched while this one is looked at, so ← / → is instant. */
  const linkInHand = (x: CommAttachment) => linkNow(x.storage_path) ?? pageLinkOf(x) ?? undefined;
  const [link, setLink] = useState<AttachmentLink | null | undefined>(() => linkInHand(a));
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [turn, setTurn] = useState(0);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  // The stand-in's own shape (thumbnail or blur), until the original has drawn.
  const [low, setLow] = useState<{ w: number; h: number } | null>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  // A new photo starts afresh: not zoomed, not turned, its own size unknown.
  const [shownId, setShownId] = useState(a.id);
  if (shownId !== a.id) {
    setShownId(a.id);
    setLink(linkInHand(a));
    setFailed(false);
    setZoom(1);
    setTurn(0);
    setNat(null);
    setLow(null);
  }

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  // Only when no link is in hand: ask, in the same batch the thumbnails use.
  const needLink = link === undefined;
  useEffect(() => {
    if (!needLink) return;
    let live = true;
    void linkFor(a.storage_path).then((l) => live && setLink(l));
    return () => {
      live = false;
    };
  }, [a.storage_path, needLink]);

  // The neighbours' originals, fetched while this photo is looked at.
  useEffect(() => {
    if (images.length < 2) return;
    for (const i of [index + 1, index - 1]) {
      const n = images[(i + images.length) % images.length];
      if (!n || n.id === a.id) continue;
      const inHand = linkInHand(n);
      if (inHand) warmImage(inHand.url);
      else void linkFor(n.storage_path).then((l) => warmImage(l?.url));
    }
  }, [index, images, a.id]);

  // Take the keys on open; hand focus back to the thumbnail on close.
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    rootRef.current?.focus();
    return () => back?.focus?.();
  }, []);

  // The stage's size, for "Fit".
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const go = (by: number) => {
    if (many) onIndex((index + by + images.length) % images.length);
  };

  /** Change the zoom, keeping the middle of what is on screen in the middle. */
  function zoomTo(next: number) {
    const z = Math.min(MAX_ZOOM, Math.max(1, Math.round(next * 100) / 100));
    const st = stageRef.current;
    if (!st || z === zoom) return;
    const cx = (st.scrollLeft + st.clientWidth / 2) / st.scrollWidth;
    const cy = (st.scrollTop + st.clientHeight / 2) / st.scrollHeight;
    setZoom(z);
    requestAnimationFrame(() => {
      st.scrollLeft = cx * st.scrollWidth - st.clientWidth / 2;
      st.scrollTop = cy * st.scrollHeight - st.clientHeight / 2;
    });
  }
  const stepIn = () => zoomTo(ZOOMS.find((z) => z > zoom) ?? zoom);
  const stepOut = () => zoomTo([...ZOOMS].reverse().find((z) => z < zoom) ?? 1);
  const rotate = () => setTurn((t) => (t + 90) % 360);

  // Ctrl + wheel, pinch and swipe need native listeners (passive: false).
  const live = useRef({ stepIn, stepOut, zoomTo, zoom, go });
  useEffect(() => {
    live.current = { stepIn, stepOut, zoomTo, zoom, go };
  });
  useEffect(() => {
    const st = stageRef.current;
    if (!st) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (e.deltaY < 0) live.current.stepIn();
      else live.current.stepOut();
    };
    let pinch: { dist: number; zoom: number } | null = null;
    let swipe: { x: number; y: number } | null = null;
    const gap = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        pinch = { dist: gap(e.touches), zoom: live.current.zoom };
        swipe = null;
      } else if (e.touches.length === 1 && live.current.zoom === 1) {
        swipe = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      live.current.zoomTo(pinch.zoom * (gap(e.touches) / pinch.dist));
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinch = null;
      if (swipe && e.changedTouches.length) {
        const dx = e.changedTouches[0].clientX - swipe.x;
        const dy = e.changedTouches[0].clientY - swipe.y;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) live.current.go(dx < 0 ? 1 : -1);
        swipe = null;
      }
    };
    st.addEventListener("wheel", onWheel, { passive: false });
    st.addEventListener("touchstart", onTouchStart, { passive: true });
    st.addEventListener("touchmove", onTouchMove, { passive: false });
    st.addEventListener("touchend", onTouchEnd);
    st.addEventListener("touchcancel", onTouchEnd);
    return () => {
      st.removeEventListener("wheel", onWheel);
      st.removeEventListener("touchstart", onTouchStart);
      st.removeEventListener("touchmove", onTouchMove);
      st.removeEventListener("touchend", onTouchEnd);
      st.removeEventListener("touchcancel", onTouchEnd);
    };
  }, []);

  // The picture's box: a quarter turn swaps width and height, and Fit is
  // measured against the turned shape. Never enlarged past its own size at Fit.
  const odd = turn % 180 !== 0;
  const fit = nat && box ? Math.min(box.w / (odd ? nat.h : nat.w), box.h / (odd ? nat.w : nat.h), 1) : 1;
  const s = fit * zoom;
  const zoomed = zoom > 1;
  /* The stand-in is drawn at the size the ORIGINAL will take — filling the stage, as a
     1,600 px photo (the upload shrink's edge) does at Fit — so the sharp photo replaces it in
     place rather than growing out of a 480 px square. Not capped at its own size: it is a
     placeholder for a bigger picture, and a slightly soft frame for a moment is the point. */
  const lowFit = low && box ? Math.min(box.w / (odd ? low.h : low.w), box.h / (odd ? low.w : low.h)) : null;
  // Not when there is no link at all (no access): then the "could not be shown" line stands alone.
  const standIn = !nat && !failed && link !== null ? (link?.thumb ?? a.links?.preview ?? null) : null;
  const blurOnly = standIn !== null && standIn === a.links?.preview;

  function onKeyDown(e: ReactKeyboardEvent) {
    const onSlider = (e.target as HTMLElement).matches?.('input[type="range"]');
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowLeft" && !onSlider && !zoomed) go(-1);
    else if (e.key === "ArrowRight" && !onSlider && !zoomed) go(1);
    else if (e.key === "r" || e.key === "R") rotate();
    else if (e.key === "+" || e.key === "=") stepIn();
    else if (e.key === "-" || e.key === "_") stepOut();
    else if (e.key === "0") zoomTo(1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  const icon =
    "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[#e5e7eb] hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#60a5fa] disabled:opacity-40";
  const arrow =
    "absolute top-1/2 z-10 -mt-6 flex h-12 w-12 items-center justify-center rounded-full bg-white text-[#111827] shadow-[0_2px_8px_rgba(0,0,0,.35)] hover:bg-[#f3f4f6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#60a5fa] max-md:h-11 max-md:w-11";

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${a.file_name}, photo ${index + 1} of ${images.length}`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="fixed inset-0 z-[120] flex flex-col bg-[#1a1d21] text-[#f3f4f6] outline-none"
    >
      <div className="flex h-14 shrink-0 items-center gap-3 pl-5 pr-3">
        <div className="min-w-0 flex-1">
          {/* truncate-reveal: exempt -- the full name is the dialog's label and the title tooltip */}
          <div className="truncate text-sm font-semibold" title={a.file_name}>
            {a.file_name}
          </div>
          <div className="text-xs text-[#a1a8b5]">{fileSize(a.size_bytes)}</div>
        </div>
        {many && (
          <span className="text-[13px] tabular-nums text-[#d1d5db]" aria-live="polite">
            {index + 1} of {images.length}
          </span>
        )}
        <button type="button" onClick={onClose} aria-label="Close (Esc)" title="Close (Esc)" className={icon}>
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="relative min-h-0 flex-1">
        <div
          ref={stageRef}
          className={cn(
            "flex h-full w-full touch-pan-x touch-pan-y overflow-auto",
            zoomed ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in",
          )}
          onDoubleClick={() => zoomTo(zoom > 1 ? 1 : 2)}
          onPointerDown={(e) => {
            if (!zoomed || e.pointerType === "touch") return; // a finger scrolls natively
            const st = e.currentTarget;
            drag.current = { x: e.clientX, y: e.clientY, left: st.scrollLeft, top: st.scrollTop };
            st.setPointerCapture(e.pointerId);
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
          {standIn && (
            /* THE STAND-IN (step 2 above): the thumbnail the chat already drew, or the 24 px
               blur, centred at the original's fitted size. Gone the moment the original draws. */
            // eslint-disable-next-line @next/next/no-img-element -- a cached signed thumbnail or an inline data URI
            <img
              src={standIn}
              alt=""
              aria-hidden
              draggable={false}
              onLoad={(e) => setLow({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
              className={cn(
                "pointer-events-none absolute left-1/2 top-1/2 max-w-none select-none",
                blurOnly && "blur-xl",
                !lowFit && "invisible",
              )}
              style={
                low && lowFit
                  ? { width: low.w * lowFit, height: low.h * lowFit, transform: `translate(-50%, -50%) rotate(${turn}deg)` }
                  : undefined
              }
            />
          )}
          {link === undefined ? (
            standIn ? null : (
              <p className="m-auto flex items-center gap-2 text-sm text-[#a1a8b5]">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading the photo…
              </p>
            )
          ) : !link?.url || failed ? (
            <p className="m-auto flex items-center gap-2 text-sm text-[#a1a8b5]" role="alert">
              <ImageOff className="h-4 w-4" /> The photo could not be shown. Download it instead.
            </p>
          ) : (
            <div
              className="relative m-auto shrink-0"
              style={nat ? { width: (odd ? nat.h : nat.w) * s, height: (odd ? nat.w : nat.h) * s } : undefined}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed storage link (see Thumb) */}
              <img
                src={link.url}
                alt={a.file_name}
                draggable={false}
                onLoad={(e) => setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
                onError={() => setFailed(true)}
                decoding="async"
                className={cn("absolute left-1/2 top-1/2 max-w-none select-none", !nat && "invisible")}
                style={
                  nat
                    ? { width: nat.w * s, height: nat.h * s, transform: `translate(-50%, -50%) rotate(${turn}deg)` }
                    : undefined
                }
              />
            </div>
          )}
        </div>
        {many && (
          <>
            {/* button-shape: exempt -- Slack's round white ← → beside the photo (user 2026-11-20) */}
            <button type="button" onClick={() => go(-1)} aria-label="Previous photo (←)" title="Previous (←)" className={cn(arrow, "left-6 max-md:left-2.5")}>
              <ArrowLeft className="h-5 w-5" />
            </button>
            {/* button-shape: exempt -- Slack's round white ← → beside the photo (user 2026-11-20) */}
            <button type="button" onClick={() => go(1)} aria-label="Next photo (→)" title="Next (→)" className={cn(arrow, "right-6 max-md:right-2.5")}>
              <ArrowRight className="h-5 w-5" />
            </button>
          </>
        )}
      </div>

      <div className="flex h-16 shrink-0 items-center gap-2 border-t border-white/5 bg-[#15171b] px-3 pb-[env(safe-area-inset-bottom)] md:px-4">
        <button
          type="button"
          onClick={rotate}
          aria-label={`Rotate 90° (R)${turn ? `, now ${turn}°` : ""}`}
          title="Rotate (R)"
          className={cn(icon, turn !== 0 && "bg-[#60a5fa]/20 text-[#bfdbfe]")}
        >
          <RotateCw className="h-[18px] w-[18px]" />
        </button>
        <div className="flex h-10 items-center gap-1 rounded-[10px] bg-white/[.08] px-1">
          <button type="button" onClick={stepOut} disabled={zoom <= 1} aria-label="Zoom out (−)" title="Zoom out (−)" className={cn(icon, "h-8 w-8")}>
            <Minus className="h-4 w-4" />
          </button>
          <input
            type="range"
            min={100}
            max={MAX_ZOOM * 100}
            step={10}
            value={Math.round(zoom * 100)}
            onChange={(e) => zoomTo(Number(e.target.value) / 100)}
            aria-label="Zoom"
            aria-valuetext={`${Math.round(zoom * 100)}%`}
            autoComplete="off"
            className="w-20 accent-[#60a5fa] md:w-28"
          />
          <button type="button" onClick={stepIn} disabled={zoom >= MAX_ZOOM} aria-label="Zoom in (+)" title="Zoom in (+)" className={cn(icon, "h-8 w-8")}>
            <Plus className="h-4 w-4" />
          </button>
          <span className="w-11 pr-1 text-right text-[13px] tabular-nums text-[#d1d5db] max-md:hidden">
            {Math.round(zoom * 100)}%
          </span>
        </div>
        <div className="flex-1" />
        {onShare && (
          <button type="button" onClick={() => onShare(a)} disabled={sharing} aria-label={shareReady ? "File is ready, share it" : "Share to another app"} title="Share" className={cn(icon, shareReady && "bg-success-solid text-white hover:bg-success-solid-hover")}>
            {sharing ? <Loader2 className="h-[18px] w-[18px] animate-spin" /> : <Share2 className="h-[18px] w-[18px]" />}
          </button>
        )}
        <button type="button" onClick={() => onDownload(a)} disabled={downloading} aria-label="Download" title="Download" className={icon}>
          {downloading ? <Loader2 className="h-[18px] w-[18px] animate-spin" /> : <Download className="h-[18px] w-[18px]" />}
        </button>
        {link?.url && (
          <a href={link.url} target="_blank" rel="noopener noreferrer" aria-label="Open the original in a new tab" title="Open original" className={icon}>
            <ExternalLink className="h-[18px] w-[18px]" />
          </a>
        )}
      </div>
    </div>,
    document.body,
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
