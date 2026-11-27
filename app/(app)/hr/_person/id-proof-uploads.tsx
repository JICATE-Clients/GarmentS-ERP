"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { BookOpen, CarFront, CreditCard, ExternalLink, FileText, IdCard, Paperclip, Vote, X, type LucideIcon } from "lucide-react";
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
  registerOtherDocument,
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

/**
 * THE NUMBER BESIDE EACH COPY (user 2026-11-25: "like Valid Upto on the driving licence,
 * a line for every document to enter its number"). Each card's number is a column on the
 * person's own row, saved with the editor's Save — the copy uploads on its own.
 * `clean` is what the box accepts as it is typed.
 */
export const SLOT_NUMBER: Record<
  IdProofSlot,
  { label: string; clean: (v: string) => string; numeric?: boolean; maxLength?: number }
> = {
  AADHAAR: { label: "Aadhaar No", clean: (v) => v.replace(/\D/g, ""), numeric: true, maxLength: 12 },
  PAN: { label: "PAN No", clean: (v) => v.replace(/[^A-Za-z0-9]/g, ""), maxLength: 10 },
  RATION: { label: "Card No", clean: (v) => v },
  DL: { label: "Licence No", clean: (v) => v },
  VOTER: { label: "Voter ID No", clean: (v) => v },
  // The passbook line is the ACCOUNT number (user 2026-11-25: "it is acc no, not passbook no").
  PASSBOOK: { label: "A/c No", clean: (v) => v.replace(/\D/g, ""), numeric: true },
  PASSPORT: { label: "Passport No", clean: (v) => v },
};

const SLOTS: { slot: IdProofSlot; title: string; icon: LucideIcon }[] = [
  { slot: "AADHAAR", title: "Aadhaar Card", icon: IdCard },
  // PAN joined 2026-11-24 (user: "for PAN card also we need attachment").
  { slot: "PAN", title: "PAN Card", icon: CreditCard },
  // Ration Card and Passport taken off (user 2026-11-27: "remove the ration card and
  // passport"). Copies already filed stay on HR ▸ People Documents; their slots stay in
  // IdProofSlot so those rows still resolve.
  // 2026-11-25 (user: "add voter id, passbook, passport").
  { slot: "VOTER", title: "Voter ID", icon: Vote },
  { slot: "PASSBOOK", title: "Bank Passbook", icon: BookOpen },
  // LAST (user 2026-11-25): the one card with two lines (number + Valid Upto) sits in the
  // last row beside Additional Documents, so the four above are all the same height.
  { slot: "DL", title: "Driving Licence", icon: CarFront },
];

/** Files chosen on a NEW record, held until Save creates the person (user 2026-11-23:
 *  "attach not working" — on Add New Staff there was no person to attach to). */
export type PendingIdProofs = {
  files: Partial<Record<IdProofSlot, File>>;
  dlExpiry: string;
  /** Additional documents chosen on a new record, each with the name it files under. */
  others: { name: string; file: File }[];
};
export const NO_PENDING_PROOFS: PendingIdProofs = { files: {}, dlExpiry: "", others: [] };

function fileProblem(slot: IdProofSlot, file: File, dlExpiry: string): string | null {
  if (!(DOC_ACCEPT as readonly string[]).includes(file.type)) return "Only PDF, JPEG or PNG files";
  if (file.size > DOC_MAX_BYTES) return "The file is over 5 MB";
  if (slot === "DL" && !dlExpiry) return "Enter the licence's Valid Upto first";
  return null;
}

/** Puts one file into the person's folder. Returns its path, or an error. */
async function putFile(person: string, file: File): Promise<{ path: string } | { error: string }> {
  const f = await documentFolder(person);
  if (!f.ok) return { error: f.error };
  const ext = (file.name.split(".").pop() ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
  const path = `${f.folder}/${crypto.randomUUID()}.${ext}`;
  const up = await createClient().storage.from(DOC_BUCKET).upload(path, file, { upsert: false, contentType: file.type });
  if (up.error) return { error: `Upload failed - ${up.error.message}` };
  return { path };
}

/** Uploads one ADDITIONAL document under the name given to it. Returns an error, or null. */
export async function uploadOtherDocument(person: string, name: string, file: File): Promise<string | null> {
  if (!name.trim()) return "Name the document first";
  const bad = fileProblem("PAN", file, "");
  if (bad) return bad;
  const put = await putFile(person, file);
  if ("error" in put) return put.error;
  const r = await registerOtherDocument({ person, doc_name: name, storage_path: put.path, file_name: file.name });
  if (!r.ok) {
    await discardDocumentUpload(put.path);
    return r.error;
  }
  return null;
}

/** Uploads one copy into the person's folder and registers it. Returns an error, or null. */
export async function uploadIdProof(person: string, slot: IdProofSlot, file: File, dlExpiry: string): Promise<string | null> {
  const bad = fileProblem(slot, file, dlExpiry);
  if (bad) return bad;
  const put = await putFile(person, file);
  if ("error" in put) return put.error;
  const path = put.path;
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
  for (const o of pending.others) {
    const e = await uploadOtherDocument(person, o.name, o.file);
    if (e) errs.push(`${o.name}: ${e}`);
  }
  return errs;
}

export function IdProofUploads({
  person,
  dlValidUpto,
  pending,
  onPending,
  aadhaarRequired = false,
  onLoaded,
  numbers,
  onNumber,
}: {
  person: string | null;
  dlValidUpto: string | null;
  pending: PendingIdProofs;
  onPending: (next: PendingIdProofs) => void;
  /** Aadhaar is MANDATORY (user 2026-11-25): a red star, and "Not attached" in red. The
   *  Save rule itself lives in the editor's `sectionValidity`, which this only draws. */
  aadhaarRequired?: boolean;
  /** Told what is attached after every load, so the editor's Save rule can see it. */
  onLoaded?: (state: IdProofState) => void;
  /** Each card's typed number (SLOT_NUMBER); omitted = the cards show no number line. */
  numbers?: Partial<Record<IdProofSlot, string | null>>;
  onNumber?: (slot: IdProofSlot, value: string | null) => void;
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
  const otherInput = useRef<HTMLInputElement | null>(null);
  const [otherName, setOtherName] = useState("");
  const [busyOther, setBusyOther] = useState(false);
  useUnsavedGuard(isPending);

  const refresh = useCallback(() => {
    if (!person) return;
    void loadIdProofs(person).then((st) => {
      setState(st);
      onLoaded?.(st);
    });
  }, [person, onLoaded]);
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

  /** An ADDITIONAL document: any other copy, under the name typed beside it. */
  function attachOther(file: File) {
    const name = otherName.trim().toUpperCase();
    if (!name) return toastError("Name the document first");
    if (!person) {
      onPending({ ...pending, others: [...pending.others, { name, file }] });
      setOtherName("");
      return;
    }
    setBusyOther(true);
    startTransition(async () => {
      try {
        const e = await uploadOtherDocument(person, name, file);
        if (e) return toastError(e);
        success("Attached - waiting for HR to verify");
        setOtherName("");
        refresh();
      } finally {
        setBusyOther(false);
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
        // THREE TO A ROW (user 2026-11-25), two on a narrower pane, one on a phone.
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {SLOTS.map(({ slot, title, icon: Icon }) => {
            const doc = state?.docs[slot];
            const held = !person ? pending.files[slot] : undefined;
            return (
              /* ONE ROW PER CARD (user 2026-11-24: "make Document Numbers fit the screen"):
                 icon · name over its state · Attach on the right, instead of three stacked
                 lines — the four cards take two short rows, not two tall ones. */
              <div key={slot} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-lg border border-border bg-surface px-3 py-1.5">
                <span className="grid size-7 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                  <Icon className="size-4" aria-hidden />
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold">
                      {title}
                      {slot === "AADHAAR" && aadhaarRequired && (
                        <span className="ml-0.5 text-danger" aria-hidden>
                          *
                        </span>
                      )}
                    </span>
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
                    </span>
                  ) : null /* No "Not attached" line (2026-11-25): an empty card says so, and
                      the number line needs the height. */}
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
                {/* A PAPERCLIP, NOT A WORD (2026-11-25): three cards to a row left the
                    name "Aadhaar Card" wrapping beside a word-wide button. The word is
                    the button's name and its hover text. */}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 w-8 shrink-0 px-0"
                  disabled={busy !== null}
                  aria-label={`${doc || held ? "Replace" : "Attach"} ${title}`}
                  title={busy === slot ? "Uploading…" : doc || held ? "Replace" : "Attach"}
                  onClick={() => inputs.current[slot]?.click()}
                >
                  <Paperclip className={busy === slot ? "size-4 animate-pulse" : "size-4"} aria-hidden />
                </Button>
                  {numbers && onNumber && (
                    <label className="flex basis-full items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
                      {SLOT_NUMBER[slot].label}
                      <Input
                        className="h-8 min-w-0 flex-1"
                        inputMode={SLOT_NUMBER[slot].numeric ? "numeric" : undefined}
                        maxLength={SLOT_NUMBER[slot].maxLength}
                        value={numbers[slot] ?? ""}
                        onChange={(e) => onNumber(slot, SLOT_NUMBER[slot].clean(e.target.value) || null)}
                      />
                    </label>
                  )}
                  {slot === "DL" && (
                    <label className="flex basis-full items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
                      Valid Upto
                      <Input
                        type="date"
                        className="h-8 min-w-0 flex-1"
                        value={dlExpiry}
                        onChange={(e) => setDlExpiry(e.target.value)}
                      />
                      {doc?.expires_on && !dlExpiry && <span>{fmtDate(doc.expires_on)}</span>}
                    </label>
                  )}

              </div>
            );
          })}
        </div>
      )}

      {/* ADDITIONAL DOCUMENTS (user 2026-11-25): every other copy — a certificate, a
          marksheet — attached under the name typed beside it. Optional. Its own section
          below the cards (user 2026-11-25: "bring it down like before"). */}
      <h4 className="pt-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">Additional Documents</h4>
        {(state?.others ?? []).map((o) => (
          <div key={o.storage_path} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-surface px-3 py-2">
            <span className="grid size-7 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
              <FileText className="size-4" aria-hidden />
            </span>
            <span className="text-sm font-semibold">{o.doc_name}</span>
            <span className="text-xs text-muted-foreground">{lifecycleLabel(o.status as never)}</span>
            <button
              type="button"
              onClick={() => open(o.storage_path)}
              className="flex min-w-0 items-center gap-1.5 text-left text-xs text-primary hover:underline"
            >
              <ExternalLink className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{o.file_name}</span>
            </button>
          </div>
        ))}
        {!person &&
          pending.others.map((o, i) => (
            <div key={`${o.name}-${i}`} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-surface px-3 py-2">
              <span className="grid size-7 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                <FileText className="size-4" aria-hidden />
              </span>
              <span className="text-sm font-semibold">{o.name}</span>
              <span className="min-w-0 truncate text-xs">{o.file.name}</span>
              <button
                type="button"
                aria-label={`Remove ${o.name}`}
                className="ml-auto grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted"
                onClick={() => onPending({ ...pending, others: pending.others.filter((_, j) => j !== i) })}
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
          ))}
        {/* ON A PHONE the label sits on its own line and the box shares the next with Attach
            (user 2026-11-25, screenshot 201753: the fixed 16rem box ran off the screen and hid
            Attach). From sm up it is one line, as before. */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <label htmlFor="id-other-name" className="basis-full whitespace-nowrap text-sm font-semibold sm:basis-auto sm:shrink-0">
            Document Name :
          </label>
          <div className="min-w-0 flex-1 sm:w-64 sm:flex-none">
            <Input
              id="id-other-name"
              className="h-8 w-full"
              style={{ maxWidth: "100%" }}
              value={otherName}
              onChange={(e) => setOtherName(e.target.value)}
            />
          </div>
          <input
            ref={otherInput}
            type="file"
            accept={DOC_ACCEPT.join(",")}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) attachOther(file);
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            disabled={busyOther || busy !== null || !otherName.trim()}
            onClick={() => otherInput.current?.click()}
          >
            <Paperclip className="size-4" aria-hidden />
            {busyOther ? "Uploading…" : "Attach"}
          </Button>
        </div>
    </div>
  );
}
