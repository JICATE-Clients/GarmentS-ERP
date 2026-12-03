import { createClient } from "@/lib/supabase/client";
import { styleKey } from "@/lib/orders/amendments/style-key";
import { cutGarment } from "@/lib/sales/costing-read/picture";
import { PO_IMPORT_BUCKET, poImportPath, type PoDraft } from "./types";

/**
 * THE GARMENTS PICTURED ON THE BUYER'S PO, one per style (user 2026-12-03, as the tech-pack
 * reader does). Order Entry will not save a style without a file, and the PO carries it.
 * Never throws: a picture that cannot be cut is attached by hand, and the order still opens.
 */
export async function poPictures(importId: string, file: { storage_path: string; file_name: string; mime_type: string }, pictures: PoDraft["pictures"]) {
  const out: { style_ref_no: string; file_name: string; storage_path: string; size_bytes: number }[] = [];
  const readable = file.mime_type === "application/pdf" || file.mime_type.startsWith("image/");
  if (!readable || !pictures.length) return out;
  try {
    const bucket = createClient().storage.from(PO_IMPORT_BUCKET);
    const { data } = await bucket.download(file.storage_path);
    if (!data) return out;
    const source = new File([data], file.file_name, { type: file.mime_type });
    for (const p of pictures) {
      const ref = styleKey(p.style_ref_no);
      if (!ref || out.some((x) => x.style_ref_no === ref)) continue;
      const cut = await cutGarment(source, p.box);
      if (!cut) continue;
      const path = poImportPath(importId, crypto.randomUUID(), "garment.jpg");
      const { error } = await bucket.upload(path, cut, { contentType: "image/jpeg" });
      if (!error) out.push({ style_ref_no: ref, file_name: `${ref} from buyer PO.jpg`, storage_path: path, size_bytes: cut.size });
    }
  } catch {
    // Whatever was cut so far is kept.
  }
  return out;
}
