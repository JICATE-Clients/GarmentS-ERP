"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { CarFront, CreditCard, ExternalLink, IdCard, Paperclip, ShoppingBasket, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { createClient } from "@/lib/supabase/client";
import { fmtDate } from "@/lib/format";
import {
  discardDocumentUpload,
  documentFolder,
  documentLink,
  loadIdProofs,
  registerIdProof,
  type IdProofSlot,
  type IdProofState,
} from "@/lib/hr/lifecycle-actions";
import { DOC_ACCEPT, DOC_BUCKET, DOC_MAX_BYTES, lifecycleLabel } from "@/lib/hr/lifecycle-types";

/**
 * ID PROOFS ARE ATTACHED, NOT TYPED (user 2026-11-23: "Aadhaar card, ration card, driving
 * licence — an image should be attached, not typing the number").
 *
 * Each tile uploads straight into the person's folder of the private HR documents bucket
 * and registers it through the same RPC as HR ▸ People Documents, so the copy appears on
 * that checklist and waits for HR to verify it there. A re-upload replaces the current
 * copy (history kept). A new record has no folder yet — the tiles say to save first.
 */

const SLOTS: { slot: IdProofSlot; title: string; icon: LucideIcon }[] = [
  { slot: "AADHAAR", title: "Aadhaar Card", icon: IdCard },
  // PAN joined 2026-11-24 (user: "for PAN card also we need attachment").
  { slot: "PAN", title: "PAN Card", icon: CreditCard },
  { slot: "RATION", title: "Ration Card", icon: ShoppingBasket },
  { slot: "DL", title: "Driving Licence", icon: CarFront },
];

/** Files chosen on a NEW record, held until Save creates the person (user 2026-11-23:
 *  "attach not working" — on Add New Staff there was no person to attach to). */
export type PendingIdProofs = { files: Partial<Record<IdProofSlot, File>>; dlExpiry: string };
export const NO_PENDING_PROOFS: PendingIdProofs = { files: {}, dlExpiry: "" };

function fileProblem(slot: IdProofSlot, file: File, dlExpiry: string): string | null {
  if (!(DOC_ACCEPT as readonly string[]).includes(file.type)) return "Only PDF, JPEG or PNG files";
  if (file.size > DOC_MAX_BYTES) return "The file is over 5 MB";
  if (slot === "DL" && !dlExpiry) return "Enter the licence's Valid Upto first";
  return null;
}

/** Uploads one copy into the person's folder and registers it. Returns an error, or null. */
export async function uploadIdProof(person: string, slot: IdProofSlot, file: File, dlExpiry: string): Promise<string | null> {
  const bad = fileProblem(slot, file, dlExpiry);
  if (bad) return bad;
  const f = await documentFolder(person);
  if (!f.ok) return f.error;
  const ext = (file.name.split(".").pop() ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
  const path = `${f.folder}/${crypto.randomUUID()}.${ext}`;
  const up = await createClient().storage.from(DOC_BUCKET).upload(path, file, { upsert: false, contentType: file.type });
  if (up.error) return `Upload failed - ${up.error.message}`;
  const r = await registerIdProof({ person, slot, storage_path: path, file_name: file.name, expires_on: slot === "DL" ? dlExpiry : "" });
  if (!r.ok) {
    await discardDocumentUpload(path);
    return r.error;
  }
  return null;
}

/** After a new person is created: upload every held copy. Returns the errors, by title. */
export async function uploadPendingIdProofs(person: string, pending: PendingIdProofs): Promise<string[]> {
  const errs: string[] = [];
  for (const { slot, title } of SLOTS) {
    const file = pending.files[slot];
    if (!file) continue;
    const e = await uploadIdProof(person, slot, file, pending.dlExpiry);
    if (e) errs.push(`${title}: ${e}`);
  }
  return errs;
}

export function IdProofUploads({
  person,
  dlValidUpto,
  pending,
  onPending,
}: {
  person: string | null;
  dlValidUpto: string | null;
  pending: PendingIdProofs;
  onPending: (next: PendingIdProofs) => void;
}) {
  const { success, error: toastError } = useToast();
  const [state, setState] = useState<IdProofState | null>(null);
  const [isPending, startTransition] = useTransition();
  const [busy, setBusy] = useState<IdProofSlot | null>(null);
  const [savedDlExpiry, setSavedDlExpiry] = useState(dlValidUpto ?? "");
  // A new record keeps the licence date with its held file, so Save can send both.
  const dlExpiry = person ? savedDlExpiry : pending.dlExpiry || (dlValidUpto ?? "");
  const setDlExpiry = (v: string) => (person ? setSavedDlExpiry(v) : onPending({ ...pending, dlExpiry: v }));
  const inputs = useRef<Partial<Record<IdProofSlot, HTMLInputElement | null>>>({});
  useUnsavedGuard(isPending);

  const refresh = useCallback(() => {
    if (!person) return;
    void loadIdProofs(person).then(setState);
  }, [person]);
  useEffect(refresh, [refresh]);

  function attach(slot: IdProofSlot, file: File) {
    const bad = fileProblem(slot, file, dlExpiry);
    if (bad) return toastError(bad);
    if (!person) {
      // New record: hold it — Save uploads it once the person exists.
      onPending({ ...pending, dlExpiry, files: { ...pending.files, [slot]: file } });
      return;
    }
    setBusy(slot);
    startTransition(async () => {
      try {
        const e = await uploadIdProof(person, slot, file, dlExpiry);
        if (e) return toastError(e);
        success("Attached - waiting for HR to verify");
        refresh();
      } finally {
        setBusy(null);
      }
    });
  }

  function open(path: string) {
    startTransition(async () => {
      const r = await documentLink(path);
      if (r.ok) window.open(r.url, "_blank", "noopener");
      else toastError(r.error);
    });
  }

  return (
    <div data-full-row className="space-y-2">
      <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">ID Proof Copies</h4>
      {/* A new record has no folder yet: the tiles stand, Attach greyed (user 2026-11-23
          asked for the "save first" sentence to go). */}
      {(
        <div className="grid gap-2 sm:grid-cols-2">
          {SLOTS.map(({ slot, title, icon: Icon }) => {
            const doc = state?.docs[slot];
            const held = !person ? pending.files[slot] : undefined;
            return (
              /* ONE ROW PER CARD (user 2026-11-24: "make Document Numbers fit the screen"):
                 icon · name over its state · Attach on the right, instead of three stacked
                 lines — the four cards take two short rows, not two tall ones. */
              <div key={slot} className="flex items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2">
                <span className="grid size-7 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                  <Icon className="size-4" aria-hidden />
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold">{title}</span>
                    {doc && <span className="text-xs text-muted-foreground">{lifecycleLabel(doc.status as never)}</span>}
                  </div>
                  {doc ? (
                    <button
                      type="button"
                      onClick={() => open(doc.storage_path)}
                      className="flex min-w-0 max-w-full items-center gap-1.5 text-left text-xs text-primary hover:underline"
                    >
                      <ExternalLink className="size-3.5 shrink-0" aria-hidden />
                      <span className="truncate">{doc.file_name}</span>
                    </button>
                  ) : held ? (
                    <span className="flex min-w-0 items-center gap-1.5 text-xs">
                      <span className="truncate">{held.name}</span>
                      <span className="shrink-0 text-muted-foreground">· attaches on Save</span>
                    </span>
                  ) : (
                    <span className="block text-xs text-muted-foreground">Not attached</span>
                  )}
                  {slot === "DL" && (
                    <label className="flex items-center gap-2 whitespace-nowrap text-xs text-muted-foreground">
                      Valid Upto
                      <Input
                        type="date"
                        className="h-8 w-40"
                        value={dlExpiry}
                        onChange={(e) => setDlExpiry(e.target.value)}
                      />
                      {doc?.expires_on && !dlExpiry && <span>{fmtDate(doc.expires_on)}</span>}
                    </label>
                  )}
                </div>
                <input
                  ref={(el) => {
                    inputs.current[slot] = el;
                  }}
                  type="file"
                  accept={DOC_ACCEPT.join(",")}
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) attach(slot, file);
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  disabled={busy !== null}
                  onClick={() => inputs.current[slot]?.click()}
                >
                  <Paperclip className="size-4" aria-hidden />
                  {busy === slot ? "Uploading…" : doc || held ? "Replace" : "Attach"}
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
