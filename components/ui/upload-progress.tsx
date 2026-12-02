"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Clock, Loader2, RotateCw, X } from "lucide-react";
import { Truncated } from "@/components/ui/truncated";
import { acquireBusy } from "@/lib/reload-guard";
import { UPLOAD_CANCELLED, uploadWithProgress } from "@/lib/storage/upload-with-progress";
import { cn } from "@/lib/utils";

/**
 * THE UPLOAD QUEUE AND ITS PROGRESS LIST (user 2026-12-02; design approved as the
 * "File Upload Progress" artifact). Every file shows its name, size, a bar, how
 * much is sent and left, the speed, the time left and a status word — and a
 * failed one keeps its row with a Retry.
 *
 * ONE AT A TIME, IN ORDER. Files wait their turn rather than racing: a factory
 * line shares one uplink, and two halves of two files is worse than one whole
 * file. Picking more files while one is uploading QUEUES them — the old control
 * refused the click.
 *
 * A finished row clears itself after a moment — the file is then on screen as a
 * tile, so a second "Uploaded" line would answer the same question twice. A
 * failed or cancelled row stays until the operator retries or dismisses it.
 *
 * While anything is waiting or uploading the silent auto-reload is held off
 * (`acquireBusy`, lib/reload-guard.ts): a deploy landing mid-upload would throw
 * the file away with no word said.
 */
export type UploadStatus = "waiting" | "uploading" | "done" | "failed" | "cancelled";

export type UploadItem<M> = {
  id: string;
  file: File;
  bucket: string;
  path: string;
  /** Whatever the caller needs back when the file lands (the row to add). */
  meta: M;
  status: UploadStatus;
  loaded: number;
  /** Bytes per second, smoothed so the time-left figure does not jitter. */
  speed: number;
  error: string | null;
};

const DONE_LINGER_MS = 2500;

export function useUploadQueue<M>(onUploaded: (item: UploadItem<M>) => void) {
  const items = useRef<UploadItem<M>[]>([]);
  const running = useRef<{ id: string; abort: () => void } | null>(null);
  /* The ref is the truth the async callbacks read; the state is the copy render
     reads (the compiler refuses a ref read during render). `commit` keeps them one. */
  const [snapshot, setSnapshot] = useState<UploadItem<M>[]>([]);
  const commit = useCallback((next: UploadItem<M>[]) => {
    items.current = next;
    setSnapshot(next);
  }, []);
  const landed = useRef(onUploaded);
  useEffect(() => {
    landed.current = onUploaded;
  }, [onUploaded]);

  const patch = useCallback((id: string, p: Partial<UploadItem<M>>) => {
    commit(items.current.map((it) => (it.id === id ? { ...it, ...p } : it)));
  }, [commit]);

  /** `pump` re-run after each file, through a ref: a callback cannot name itself. */
  const pumpNext = useRef<() => void>(() => {});
  const pump = useCallback(() => {
    if (running.current) return;
    const next = items.current.find((it) => it.status === "waiting");
    if (!next) return;
    patch(next.id, { status: "uploading", loaded: 0, speed: 0, error: null });
    let lastAt = performance.now();
    let lastLoaded = 0;
    let speed = 0;
    const handle = uploadWithProgress(next.bucket, next.path, next.file, {
      contentType: next.file.type,
      onProgress: (loaded) => {
        const now = performance.now();
        const dt = (now - lastAt) / 1000;
        if (dt < 0.15) return; // ~6 updates a second is plenty to watch
        const inst = (loaded - lastLoaded) / dt;
        speed = speed ? speed * 0.7 + inst * 0.3 : inst;
        lastAt = now;
        lastLoaded = loaded;
        patch(next.id, { loaded, speed });
      },
    });
    running.current = { id: next.id, abort: handle.abort };
    handle.done.then((err) => {
      running.current = null;
      if (err === null) {
        patch(next.id, { status: "done", loaded: next.file.size });
        const item = items.current.find((it) => it.id === next.id);
        if (item) landed.current(item);
        setTimeout(() => commit(items.current.filter((it) => it.id !== next.id)), DONE_LINGER_MS);
      } else {
        patch(next.id, { status: err === UPLOAD_CANCELLED ? "cancelled" : "failed", error: err });
      }
      pumpNext.current();
    });
  }, [patch, commit]);
  useEffect(() => {
    pumpNext.current = pump;
  }, [pump]);

  const add = useCallback(
    (file: File, bucket: string, path: string, meta: M) => {
      commit([
        ...items.current,
        { id: crypto.randomUUID(), file, bucket, path, meta, status: "waiting", loaded: 0, speed: 0, error: null },
      ]);
      pump();
    },
    [pump, commit],
  );

  const retry = useCallback(
    (id: string) => {
      patch(id, { status: "waiting", loaded: 0, speed: 0, error: null });
      pump();
    },
    [patch, pump],
  );

  const cancel = useCallback(
    (id: string) => {
      if (running.current?.id === id) running.current.abort();
      else patch(id, { status: "cancelled", error: UPLOAD_CANCELLED });
    },
    [patch],
  );

  const dismiss = useCallback(
    (id: string) => commit(items.current.filter((it) => it.id !== id)),
    [commit],
  );

  const list = snapshot;
  const active = list.some((it) => it.status === "waiting" || it.status === "uploading");

  useEffect(() => {
    if (!active) return;
    return acquireBusy();
  }, [active]);

  // Leaving the screen stops the request rather than letting it finish into nothing.
  useEffect(() => () => running.current?.abort(), []);

  return { items: list, active, add, retry, cancel, dismiss };
}

export function fmtBytes(b: number): string {
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${Math.round(b)} B`;
}

function fmtEta(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "working it out";
  if (sec < 1) return "under 1 s";
  if (sec < 60) return `${Math.ceil(sec)} s`;
  if (sec < 3600) return `${Math.floor(sec / 60)} min ${Math.ceil(sec % 60)} s`;
  return `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min`;
}

const STATUS_STYLE: Record<UploadStatus, string> = {
  waiting: "text-muted-foreground",
  uploading: "text-primary",
  done: "text-success",
  failed: "text-danger",
  cancelled: "text-muted-foreground",
};

/**
 * The rows. Retry / Cancel / ✕ are ACTIONS, so they sit off the Tab path by the
 * standing contract ("Tab lands on fields") and stay in document order for a
 * screen reader. Nothing here is a field, so nothing here can hold the cursor.
 */
export function UploadProgressList<M>({
  queue,
  className,
}: {
  queue: Pick<ReturnType<typeof useUploadQueue<M>>, "items" | "retry" | "cancel" | "dismiss">;
  className?: string;
}) {
  if (!queue.items.length) return null;
  return (
    <ul className={cn("space-y-1", className)} aria-live="polite">
      {queue.items.map((it) => {
        const size = it.file.size;
        const pct = size ? Math.min(100, Math.floor((it.loaded / size) * 100)) : 0;
        const left = Math.max(0, size - it.loaded);
        const word =
          it.status === "uploading" ? `Uploading ${pct}%`
          : it.status === "done" ? "Uploaded"
          : it.status === "failed" ? "Failed"
          : it.status === "cancelled" ? "Cancelled"
          : "Waiting";
        const meta =
          it.status === "uploading"
            ? `${fmtBytes(it.loaded)} of ${fmtBytes(size)} · ${fmtBytes(left)} left · ${it.speed ? `${fmtBytes(it.speed)}/s · about ${fmtEta(left / it.speed)} left` : "starting…"}`
          : it.status === "failed" ? `${it.error ?? "Upload failed"} · ${fmtBytes(size)} · Retry sends it again`
          : it.status === "waiting" ? `${fmtBytes(size)} · waits for the file before it`
          : fmtBytes(size);
        const Icon =
          it.status === "uploading" ? Loader2
          : it.status === "done" ? CheckCircle2
          : it.status === "failed" ? AlertCircle
          : Clock;
        return (
          <li key={it.id} className="rounded-control border border-border bg-surface px-2 py-1.5">
            <div className="flex items-center gap-2 text-xs">
              <Icon
                className={cn("h-3.5 w-3.5 shrink-0", STATUS_STYLE[it.status], it.status === "uploading" && "animate-spin")}
                aria-hidden
              />
              <Truncated text={it.file.name} className="min-w-0 flex-1 font-medium text-foreground" />
              <span className={cn("shrink-0 whitespace-nowrap font-semibold tabular-nums", STATUS_STYLE[it.status])}>{word}</span>
              {it.status === "failed" || it.status === "cancelled" ? (
                <>
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => queue.retry(it.id)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-control border border-border px-1.5 py-0.5 font-semibold text-primary hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <RotateCw className="h-3 w-3" aria-hidden />
                    Retry
                  </button>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`Remove ${it.file.name} from the list`}
                    onClick={() => queue.dismiss(it.id)}
                    className="shrink-0 rounded-control p-0.5 text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </>
              ) : it.status === "uploading" || it.status === "waiting" ? (
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={`Cancel ${it.file.name}`}
                  onClick={() => queue.cancel(it.id)}
                  className="shrink-0 rounded-control p-0.5 text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              ) : null}
            </div>
            <div
              className="mt-1 h-1 overflow-hidden rounded-full bg-surface-muted"
              role="progressbar"
              aria-label={it.file.name}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
            >
              <div
                className={cn(
                  "h-full rounded-full transition-[width] duration-200 motion-reduce:transition-none",
                  it.status === "failed" ? "bg-danger" : it.status === "done" ? "bg-success" : it.status === "uploading" ? "bg-primary" : "bg-muted-foreground/40",
                )}
                style={{ width: `${it.status === "done" ? 100 : pct}%` }}
              />
            </div>
            <p className={cn("mt-0.5 text-[11px] tabular-nums", it.status === "failed" ? "text-danger" : "text-muted-foreground")}>{meta}</p>
          </li>
        );
      })}
    </ul>
  );
}
