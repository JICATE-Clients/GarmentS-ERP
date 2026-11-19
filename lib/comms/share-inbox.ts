// ============================================================================
// Pulse — files shared INTO Raagam from another app (user 2026-11-19, artifact
// "Pulse – Share files from WhatsApp and other apps": "apply").
//
// Android's Share sheet lists an installed web app whose manifest declares a
// `share_target` (app/manifest.ts). The phone POSTs the files to
// SHARE_RECEIVE_PATH; the service worker (app/sw.ts) catches that POST, parks
// the files in Cache Storage under a fresh id — on THIS device only, never on a
// server — and sends the window to /comms/share?id=<id>, where the person picks
// the chats (components/comms/share-screen.tsx). Parking survives a sign-in in
// between, so a signed-out phone carries on with the same files.
//
// iPhone has no share target for web apps; nothing here can change that.
// Pure constants and tiny helpers: the service worker and the page share them.
// ============================================================================

export const SHARE_RECEIVE_PATH = "/comms/share/receive";
export const SHARE_CACHE = "pulse-share-inbox";

/** What the worker stores beside the files. */
export type ShareMeta = {
  id: string;
  at: number;
  title: string;
  text: string;
  url: string;
  files: { name: string; type: string; size: number }[];
};

export const shareMetaKey = (id: string) => `/__pulse-share/${id}/meta`;
export const shareFileKey = (id: string, i: number) => `/__pulse-share/${id}/file/${i}`;

/** Shares older than this are dropped the next time one arrives. */
export const SHARE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Some apps hand over a file with no type, or a generic one. The type decides
 * whether Pulse accepts it (ALLOWED_MIME), so read it off the extension then.
 */
const BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv: "text/csv",
  txt: "text/plain",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  wav: "audio/wav",
};

export function shareFileType(name: string, given: string): string {
  const t = (given || "").toLowerCase();
  if (t && t !== "application/octet-stream" && t !== "binary/octet-stream") return t;
  const dot = name.lastIndexOf(".");
  return (dot > 0 && BY_EXT[name.slice(dot + 1).toLowerCase()]) || t;
}
