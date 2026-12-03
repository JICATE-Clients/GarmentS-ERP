import type { SupabaseClient } from "@supabase/supabase-js";
import { outboxHasFile } from "./outbox";
import { COMM_BUCKET } from "./types";

/** `retry`: the connection, not the file — the same call again carries on. `saved`: how much the server kept, 0–1. */
export type UploadResult = { ok: true } | { ok: false; error: string; retry?: boolean; saved?: number };
/** Kept by the caller between tries of ONE file, so the next try carries on from here. */
export type UploadSession = { url?: string };

/** Storage takes a resumable upload in parts of exactly this size. */
const PART = 6 * 1024 * 1024;

/** Is this file (`fileId`) already in the chat, or in a message of mine still on its way there? */
export async function fileInChat(supabase: SupabaseClient, conversationId: string, id: string): Promise<boolean> {
  const start = `${conversationId}/${id}`;
  if (outboxHasFile(start)) return true;
  const { data } = await supabase.from("comm_attachments").select("storage_path").like("storage_path", `${start}%`).limit(1);
  return !!data?.length; // Could not be asked: let the file through.
}

/**
 * Upload one file to the private comm-files bucket WITH PROGRESS.
 *
 * The same request supabase-js's `storage.upload()` makes — the Storage REST
 * endpoint, the signed-in user's own access token, never the service role —
 * but through XMLHttpRequest, because fetch() cannot report upload progress
 * and a 20 MB drawing on a factory connection needs a bar, not a spinner.
 * Storage applies the same bucket limits and the same insert policy (an
 * active member of the folder's conversation) as before; nothing about WHO
 * may upload changes here.
 *
 * `x-upsert: false`: a key is never overwritten. Keys are generated
 * (attachmentPath), never taken from the file name.
 *
 * A file over 6 MB given a `session` goes in parts (Storage's resumable upload, the
 * tus protocol): after a dropped connection the next try asks how much arrived and
 * sends only the rest. A smaller file is one part, so it starts again.
 */
export async function uploadWithProgress(
  supabase: SupabaseClient,
  path: string,
  file: File,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
  session?: UploadSession,
): Promise<UploadResult> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!token || !base || !anon) return { ok: false, error: "You are signed out." };

  if (session && file.size > PART) {
    return uploadInParts(`${base}/storage/v1/upload/resumable`, { Authorization: `Bearer ${token}`, apikey: anon }, path, file, onProgress, session);
  }

  const url = `${base}/storage/v1/object/${COMM_BUCKET}/${path.split("/").map(encodeURIComponent).join("/")}`;
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("apikey", anon);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    // A YEAR, NOT AN HOUR (2026-11-30): a key is generated per upload and never
    // overwritten (x-upsert false), so the bytes behind it can never change —
    // a photo opened again is served from the browser, not downloaded again.
    xhr.setRequestHeader("cache-control", "max-age=31536000");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.min(e.loaded / e.total, 1));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(1);
        resolve({ ok: true });
      } else if (/duplicate|already exists/i.test(xhr.responseText)) {
        // The key belongs to this one upload, so an earlier try of it had landed.
        onProgress(1);
        resolve({ ok: true });
      } else if (xhr.status === 413) {
        resolve({ ok: false, error: "The file is over 20 MB." });
      } else if (xhr.status === 400 || xhr.status === 415) {
        resolve({ ok: false, error: "That file type cannot be shared here." });
      } else if (xhr.status === 403 || xhr.status === 401) {
        resolve({ ok: false, error: "You cannot add files to this conversation." });
      } else {
        resolve({ ok: false, error: "Upload failed. Try again.", retry: true });
      }
    };
    xhr.onerror = () => resolve({ ok: false, error: "Upload failed. Check the connection and try again.", retry: true });
    xhr.onabort = () => resolve({ ok: false, error: "Upload cancelled." });
    signal?.addEventListener("abort", () => xhr.abort());
    xhr.send(file);
  });
}

/** One request. null = no answer (the connection dropped). */
function ask(method: string, url: string, headers: Record<string, string>, body?: Blob, onSent?: (bytes: number) => void) {
  return new Promise<XMLHttpRequest | null>((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    if (onSent) xhr.upload.onprogress = (e) => onSent(e.loaded);
    xhr.onload = () => resolve(xhr);
    xhr.onerror = () => resolve(null);
    xhr.onabort = () => resolve(null);
    xhr.send(body);
  });
}

async function uploadInParts(
  endpoint: string,
  auth: Record<string, string>,
  path: string,
  file: File,
  onProgress: (fraction: number) => void,
  session: UploadSession,
): Promise<UploadResult> {
  const head = { ...auth, "Tus-Resumable": "1.0.0" };
  const stopped = (at: number): UploadResult => ({
    ok: false,
    error: "Upload stopped. Check the connection.",
    retry: true,
    saved: at / file.size,
  });
  let at = 0;

  if (session.url) {
    const r = await ask("HEAD", session.url, head);
    if (!r || r.status >= 500) return stopped(0);
    if (r.status < 300) at = Number(r.getResponseHeader("Upload-Offset")) || 0;
    else session.url = undefined; // Finished already, or too old: ask for a new one.
  }
  if (!session.url) {
    const meta = Object.entries({
      bucketName: COMM_BUCKET,
      objectName: path,
      contentType: file.type || "application/octet-stream",
      cacheControl: "31536000",
    });
    const r = await ask("POST", endpoint, {
      ...head,
      "x-upsert": "false",
      "Upload-Length": String(file.size),
      "Upload-Metadata": meta.map(([k, v]) => `${k} ${btoa(v)}`).join(","),
    });
    if (!r || r.status >= 500) return stopped(0);
    if (r.status === 409) {
      onProgress(1);
      return { ok: true }; // An earlier try of this one upload had landed whole.
    }
    const url = r.getResponseHeader("Location");
    if (r.status >= 300 || !url) {
      if (r.status === 413) return { ok: false, error: "The file is over 20 MB." };
      if (r.status === 401 || r.status === 403) return { ok: false, error: "You cannot add files to this conversation." };
      return { ok: false, error: "That file could not be uploaded." };
    }
    session.url = new URL(url, endpoint).href;
  }

  while (at < file.size) {
    const from = at;
    const r = await ask(
      "PATCH",
      session.url,
      { ...head, "Upload-Offset": String(from), "Content-Type": "application/offset+octet-stream" },
      file.slice(from, from + PART),
      (sent) => onProgress(Math.min((from + sent) / file.size, 1)),
    );
    const next = r && r.status < 300 ? Number(r.getResponseHeader("Upload-Offset")) : 0;
    if (!(next > from)) return stopped(from);
    at = next;
  }
  onProgress(1);
  return { ok: true };
}
