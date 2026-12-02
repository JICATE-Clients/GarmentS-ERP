"use client";

import { createClient } from "@/lib/supabase/client";

/**
 * ONE FILE TO SUPABASE STORAGE, WITH PROGRESS (user 2026-12-02: "show file name,
 * file size, upload progress, remaining size, estimated time, and upload status;
 * if an upload fails, provide a retry option").
 *
 * `supabase.storage.upload()` is a `fetch`, and a fetch reports no upload progress
 * — the operator saw "Uploading" and a spinner for a 90 MB video with no way to
 * tell a slow line from a dead one. An `XMLHttpRequest` to the same REST endpoint
 * (`POST /storage/v1/object/<bucket>/<path>`) is the one browser API with
 * `upload.onprogress`. Same bucket, same path, same session token, same RLS: the
 * request is exactly the one the SDK sends, so nothing about who may write where
 * changes.
 *
 * NOT RESUMABLE. A retry sends the file again from the start — the standard
 * upload endpoint keeps nothing from a broken request. Say "Retry", never "Resume".
 */
export type UploadHandle = {
  /** Resolves with null on success, or the sentence to show the operator. */
  done: Promise<string | null>;
  /** Stops the request. `done` then resolves with "Cancelled". */
  abort: () => void;
};

export const UPLOAD_CANCELLED = "Cancelled";

export function uploadWithProgress(
  bucket: string,
  path: string,
  file: Blob,
  opts: { contentType?: string; onProgress?: (loaded: number, total: number) => void } = {},
): UploadHandle {
  let xhr: XMLHttpRequest | null = null;
  let aborted = false;

  const done = (async (): Promise<string | null> => {
    // getSession() refreshes an access token that is about to expire, so a long
    // queue does not fail its fourth file on a token that lapsed mid-queue.
    const { data } = await createClient().auth.getSession();
    const token = data.session?.access_token;
    if (!token) return "Your session has ended — sign in again, then retry.";
    if (aborted) return UPLOAD_CANCELLED;

    const base = process.env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/$/, "");
    const key = path.split("/").map(encodeURIComponent).join("/");
    const url = `${base}/storage/v1/object/${encodeURIComponent(bucket)}/${key}`;

    return new Promise<string | null>((resolve) => {
      const x = new XMLHttpRequest();
      xhr = x;
      x.open("POST", url);
      x.setRequestHeader("authorization", `Bearer ${token}`);
      x.setRequestHeader("apikey", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
      x.setRequestHeader("x-upsert", "false");
      x.setRequestHeader("cache-control", "max-age=3600");
      x.setRequestHeader("content-type", opts.contentType || file.type || "application/octet-stream");
      x.upload.onprogress = (e) => {
        if (e.lengthComputable) opts.onProgress?.(e.loaded, e.total);
      };
      x.onload = () => {
        if (x.status >= 200 && x.status < 300) return resolve(null);
        resolve(storageMessage(x.responseText) ?? `Upload refused (${x.status})`);
      };
      x.onerror = () => resolve("Connection lost");
      x.ontimeout = () => resolve("The server took too long to answer");
      x.onabort = () => resolve(UPLOAD_CANCELLED);
      x.send(file);
    });
  })();

  return {
    done,
    abort: () => {
      aborted = true;
      xhr?.abort();
    },
  };
}

/** Storage answers `{ statusCode, error, message }`; the message is the readable half. */
function storageMessage(body: string): string | null {
  try {
    const j = JSON.parse(body) as { message?: string; error?: string };
    return j.message || j.error || null;
  } catch {
    return null;
  }
}
