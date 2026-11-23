"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Loader2, MessageCircle, RotateCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { attachmentDownloadUrl } from "@/lib/comms/attachment-actions";
import { isOpenableMime } from "@/lib/comms/attachments";
import type { FileKind, PulseFile } from "@/lib/comms/files-service";
import { loadChatFiles } from "@/lib/comms/pulse-actions";
import { fmtDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FILE_TILE } from "./conversation-list";
import { FileViewer, canPreview } from "./file-viewer";
import { PhotoViewer } from "./message-attachments";
import { dayKey, fileSize } from "./message-body";

type Filter = "all" | Extract<FileKind, "image" | "pdf" | "sheet" | "doc">;

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "image", label: "Photos" },
  { value: "pdf", label: "PDF" },
  { value: "sheet", label: "Excel" },
  { value: "doc", label: "Docs" },
];

/** Rows drawn before "Show more"; search and the filters still cover every file. */
const PAGE = 50;

/**
 * A chat's Files tab (user 2026-11-23, artifact "Pulse Messages Files", option
 * A): this chat's files, newest first, grouped by day, with a filter and a name
 * search. A file opens in the same viewers its message card uses; "Show in chat"
 * lands on the message that carried it.
 */
export function ChatFiles({
  conversationId,
  refreshKey,
  dayLabel,
  onShowInChat,
  onOpenFile,
}: {
  conversationId: string;
  /** Changes when a new message arrives, so a file just sent appears. */
  refreshKey: string | null;
  dayLabel: (iso: string) => string;
  onShowInChat: (f: PulseFile) => void;
  onOpenFile: (f: PulseFile) => void;
}) {
  const toast = useToast();
  const [files, setFiles] = useState<PulseFile[] | null>(null);
  const [capped, setCapped] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [fileOpen, setFileOpen] = useState<PulseFile | null>(null);
  const [photoAt, setPhotoAt] = useState<number | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    loadChatFiles(conversationId)
      .then((r) => {
        if (!live) return;
        if (r.ok) {
          setFiles(r.files);
          setCapped(r.capped);
          setFailed(false);
        } else setFailed(true);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [conversationId, refreshKey, attempt]);

  const matching = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (files ?? []).filter((f) => (filter === "all" || f.kind === filter) && (!q || f.file_name.toLowerCase().includes(q)));
  }, [files, filter, query]);
  const photos = useMemo(() => matching.filter((f) => f.kind === "image"), [matching]);

  const groups = useMemo(() => {
    const out: { key: string; label: string; files: PulseFile[] }[] = [];
    for (const f of matching.slice(0, limit)) {
      const key = dayKey(f.created_at);
      const last = out[out.length - 1];
      if (last?.key === key) last.files.push(f);
      else out.push({ key, label: dayLabel(f.created_at), files: [f] });
    }
    return out;
  }, [matching, limit, dayLabel]);

  async function download(f: { id: string; storage_path: string; file_name: string }) {
    setDownloading(f.id);
    const r = await attachmentDownloadUrl(f.storage_path, f.file_name);
    setDownloading(null);
    if (!r.ok) {
      toast.error(r.error);
      return;
    }
    window.location.assign(r.url);
  }

  function open(f: PulseFile) {
    if (f.kind === "image") setPhotoAt(photos.findIndex((p) => p.id === f.id));
    else if (canPreview(f)) setFileOpen(f);
    else if (isOpenableMime(f.mime_type)) onOpenFile(f);
    else onShowInChat(f);
  }

  const icon =
    "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";
  const photo = photoAt === null ? null : (photos[photoAt] ?? null);

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      {/* ONE THIN ROW (user 2026-11-23, artifact "Pulse: Neat chat tabs", A): search
          on the left, quiet filters on the right. The magnifier says what the box
          is for, because the app shows no placeholder text (lib/ui/placeholders.ts). */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
        <div className="relative w-full min-w-0 md:w-60">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(PAGE);
            }}
            placeholder="Search files"
            aria-label="Search files in this chat"
            className="w-full min-w-0 pl-8"
          />
        </div>
        <div className="max-w-full overflow-x-auto md:ml-auto">
          <ToggleGroup
            quiet
            label="File type"
            value={filter}
            options={FILTERS}
            onChange={(v) => {
              setFilter(v);
              setLimit(PAGE);
            }}
          />
        </div>
      </div>

      <div className="scrollbar-pulse min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {failed && files === null ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground" role="alert">
            Files could not be read.
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setFailed(false);
                setAttempt((n) => n + 1);
              }}
            >
              <RotateCw className="h-3.5 w-3.5" /> Retry
            </Button>
          </div>
        ) : files === null ? (
          <p className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading files…
          </p>
        ) : matching.length === 0 ? (
          <p className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
            {files.length === 0 ? "No files in this chat yet." : "No files match."}
          </p>
        ) : (
          <>
            {capped && <p className="px-2 py-1 text-xs text-muted-foreground">Showing the newest 1,000 files in this chat.</p>}
            {groups.map((g) => (
              <section key={g.key} aria-label={g.label}>
                <h2 className="px-2 pb-1 pt-2.5 text-xs font-bold text-muted-foreground">{g.label}</h2>
                <ul>
                  {g.files.map((f) => {
                    const [tag, tint] = FILE_TILE[f.kind];
                    return (
                      <li key={f.id} className="flex items-center gap-2.5 rounded-control px-2 py-1.5 hover:bg-surface-muted">
                        <span aria-hidden className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[11px] font-bold", tint)}>
                          {tag}
                        </span>
                        <button
                          type="button"
                          onClick={() => open(f)}
                          aria-label={`Open ${f.file_name}`}
                          className="min-w-0 flex-1 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span className="block break-all text-[13.5px] font-semibold leading-snug text-foreground hover:underline">{f.file_name}</span>
                          <span className="block text-xs text-muted-foreground">
                            {f.uploaded_by_name ?? "Former user"} · {fmtDateTime(f.created_at)} · {fileSize(f.size_bytes)}
                          </span>
                        </button>
                        {/* button-shape: exempt -- a 36px icon square in a file row */}
                        <button type="button" onClick={() => onShowInChat(f)} aria-label={`Show ${f.file_name} in chat`} title="Show in chat" className={icon}>
                          <MessageCircle className="h-[18px] w-[18px]" aria-hidden />
                        </button>
                        {/* button-shape: exempt -- a 36px icon square in a file row */}
                        <button
                          type="button"
                          onClick={() => void download(f)}
                          disabled={downloading === f.id}
                          aria-label={`Download ${f.file_name}`}
                          title="Download"
                          className={icon}
                        >
                          {downloading === f.id ? <Loader2 className="h-[18px] w-[18px] animate-spin" aria-hidden /> : <Download className="h-[18px] w-[18px]" aria-hidden />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
            {matching.length > limit && (
              <div className="flex justify-center py-2">
                <Button size="sm" variant="ghost" onClick={() => setLimit((n) => n + PAGE)}>
                  Show more
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      {fileOpen && (
        <FileViewer
          attachment={fileOpen}
          onClose={() => setFileOpen(null)}
          onDownload={(a) => void download(a)}
          downloading={downloading === fileOpen.id}
          onOpenTab={isOpenableMime(fileOpen.mime_type) ? () => onOpenFile(fileOpen) : undefined}
        />
      )}
      {photo && photoAt !== null && (
        <PhotoViewer
          images={photos}
          index={photoAt}
          onIndex={setPhotoAt}
          onClose={() => setPhotoAt(null)}
          onDownload={(a) => void download(a)}
          downloading={downloading === photo.id}
        />
      )}
    </div>
  );
}
