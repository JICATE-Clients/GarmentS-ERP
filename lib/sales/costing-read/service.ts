import "server-only";
import { aiFailureStatus } from "@/lib/ai/errors";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { writeAudit } from "@/lib/audit";
import { readTechPack } from "./anthropic";
import { isReadable, type TechPack } from "./types";

/**
 * READ ONE OF A STYLE'S FILES AS A TECH PACK (plan Part A). The file must be one of
 * that style's `sample_style_files` rows — a path from anywhere else is refused — and
 * it is downloaded through the session client, so the bucket's own policies stand
 * behind it. Nothing is written but the audit line and the usage row: the answer
 * goes back to the browser, which fills its unsaved draft.
 */

const LIMIT_BYTES = 20 * 1024 * 1024;

export type CostingReadOutcome = { ok: true; pack: TechPack; fileName: string } | { ok: false; status: number; error: string };

export async function readStyleTechPack(styleId: string, storagePath: string): Promise<CostingReadOutcome> {
  if (!(await can("sales", "edit"))) return { ok: false, status: 403, error: "You need sales edit permission to read a tech pack." };
  const sb = await createClient();
  const { data: file, error } = await sb
    .from("sample_style_files")
    .select("file_name, mime_type, size_bytes")
    .eq("style_id", styleId)
    .eq("storage_path", storagePath)
    .maybeSingle();
  if (error) return { ok: false, status: 500, error: `The style's files could not be read: ${error.message}` };
  if (!file) return { ok: false, status: 404, error: "That file is not one of this style's files." };
  if (!isReadable(file.mime_type)) return { ok: false, status: 415, error: "Only a PDF or a picture (JPG, PNG, WEBP) can be read." };
  if (Number(file.size_bytes) > LIMIT_BYTES) return { ok: false, status: 413, error: "The file is larger than 20 MB." };

  const { data: blob, error: dlError } = await sb.storage.from("sample-docs").download(storagePath);
  if (dlError || !blob) return { ok: false, status: 502, error: `The file could not be opened: ${dlError?.message ?? "no data"}` };
  const base64 = Buffer.from(await blob.arrayBuffer()).toString("base64");

  const read = await readTechPack({ base64, mime: file.mime_type });
  if (!read.ok) return { ok: false, status: aiFailureStatus(read.reason), error: read.detail };
  await writeAudit({
    action: "sample_costing.tech_pack_read",
    entityType: "sample_style",
    entityId: styleId,
    metadata: { file: file.file_name, model: read.model, components: read.pack.components.length, trims: read.pack.trims.length },
  });
  return { ok: true, pack: read.pack, fileName: String(file.file_name) };
}

/** Where a tech pack uploaded for the AI ALONE is kept — beside, never among, the
 *  style's Files (user 2026-11-28: Files are the thumbnail / report-print pictures;
 *  the tech pack the AI reads is a separate upload). */
export const techPackUploadPrefix = (styleId: string) => `techpack/${styleId}/`;

/**
 * READ A TECH PACK UPLOADED FOR THE AI (2026-11-28). The browser puts the bytes in
 * `sample-docs` under `techpack/<style>/` itself — a Vercel request body stops near
 * 4.5 MB and a buyer's PDF often does not — and sends the path. Only a path under
 * that style's own prefix is read; it is not a `sample_style_files` row, so it
 * never appears in Files or on a report.
 */
export async function readUploadedTechPack(styleId: string, storagePath: string): Promise<CostingReadOutcome> {
  if (!(await can("sales", "edit"))) return { ok: false, status: 403, error: "You need sales edit permission to read a tech pack." };
  if (!storagePath.startsWith(techPackUploadPrefix(styleId)) || storagePath.includes("..")) {
    return { ok: false, status: 400, error: "That upload does not belong to this style." };
  }
  const sb = await createClient();
  const { data: blob, error: dlError } = await sb.storage.from("sample-docs").download(storagePath);
  if (dlError || !blob) return { ok: false, status: 502, error: `The upload could not be opened: ${dlError?.message ?? "no data"}` };
  const mime = blob.type || (storagePath.toLowerCase().endsWith(".pdf") ? "application/pdf" : "");
  if (!isReadable(mime)) return { ok: false, status: 415, error: "Only a PDF or a picture (JPG, PNG, WEBP) can be read." };
  if (blob.size > LIMIT_BYTES) return { ok: false, status: 413, error: "The file is larger than 20 MB." };
  const base64 = Buffer.from(await blob.arrayBuffer()).toString("base64");

  const read = await readTechPack({ base64, mime });
  if (!read.ok) return { ok: false, status: aiFailureStatus(read.reason), error: read.detail };
  const fileName = storagePath.slice(storagePath.lastIndexOf("/") + 1).replace(/^[0-9a-f-]{36}-/, "");
  await writeAudit({
    action: "sample_costing.tech_pack_read",
    entityType: "sample_style",
    entityId: styleId,
    metadata: { file: fileName, upload: true, model: read.model, components: read.pack.components.length, trims: read.pack.trims.length },
  });
  return { ok: true, pack: read.pack, fileName };
}
