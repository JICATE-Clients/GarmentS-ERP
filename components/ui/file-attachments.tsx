"use client";

import { useCallback, useEffect, useRef, useState, type DragEvent, type PointerEvent, type ReactNode } from "react";
import {
  CheckSquare,
  Crop,
  FileText,
  ImageIcon,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Square,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLocked, useRequiredHold } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Truncated } from "@/components/ui/truncated";
import { SketchThumbnail, useSignedUrl } from "@/components/ui/sketch-thumbnail";
import { usePdfThumbnail } from "@/components/ui/pdf-thumbnail";
import { PdfImagePicker } from "@/components/ui/pdf-image-picker";
import { UploadProgressList, useUploadQueue, type UploadItem } from "@/components/ui/upload-progress";
import { createClient } from "@/lib/supabase/client";
import { coverOf, isImageFile, normalizePrimary } from "@/lib/orders/amendments/style-gallery";
import { cn } from "@/lib/utils";

/**
 * Documents attached to a record — a JPG of the style, the buyer's original PDF
 * order sheet, a shade card (client 2026-08-12).
 *
 * ## Why this is not `PhotoUpload` with more props
 *
 * `components/ui/photo-upload.tsx` holds ONE image, in the **public**
 * `employee-photos` bucket (0336), and hands back `getPublicUrl` — a URL anyone
 * can read forever, with no login. That is a defensible trade for a staff photo
 * and the wrong one for a buyer's order sheet, which carries the prices and the
 * customer's name. So this reads back through `createSignedUrl` and its bucket
 * is created `public = false`; widening `PhotoUpload` instead would have made
 * the employee screen's URLs signed too, or left this one public by inheritance.
 *
 * ## THE OBJECT OUTLIVES THE ROW, DELIBERATELY
 *
 * The file uploads the moment it is chosen; the metadata row is written on Save.
 * Removing a row therefore drops the row and LEAVES the object in the bucket,
 * and so does cancelling the edit. Deleting on removal would be tidier and is
 * the wrong call: Cancel is the operator's undo, and a delete makes the one
 * action they expect to be reversible destroy a file they may not have another
 * copy of. Orphaned objects accumulate instead. That is a known, accepted
 * remainder — a sweep is a separate job, not a silent side effect of a click.
 *
 * ## Keys
 *
 * Nothing here is field-like except the per-row kind `<Select>`, so `cycleTab`
 * (lib/focus.ts) walks straight to it and skips the buttons — which is the
 * contract, not an accident: Tab lands on FIELDS, and Upload / Remove / Open are
 * actions. They stay on the mouse and in screen-reader order. Render the panel
 * AFTER a section's fields so the Select does not become the section edge ahead
 * of them.
 *
 * The ⭐ Primary and "Print on reports" toggles (user, 2026-09-23) are actions
 * by the same rule, and are BUTTONS for it — `aria-pressed` / `role="checkbox"`
 * rather than an `<input type="checkbox">`, which `isFieldLike` would put on
 * the Tab path of every style row. Dropping files onto the add control uploads
 * through the same `handleFiles` the dialog does.
 */

export type AttachmentKind = "sketch" | "order_sheet" | "approval";

export const ATTACHMENT_KINDS: { value: AttachmentKind; label: string }[] = [
  { value: "sketch", label: "Style Sketch / Image" },
  { value: "order_sheet", label: "Buyer Order Sheet" },
  { value: "approval", label: "Approval / Shade Card" },
];

export type AttachmentRow = {
  /** Client-side row identity, as every child grid on these screens uses. */
  key: string;
  doc_kind: AttachmentKind | "";
  file_name: string;
  /** Path WITHIN the bucket. Never a URL — a signed one expires. */
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  /**
   * WHICH STYLE THIS DOCUMENT BELONGS TO — null for a document that belongs to
   * the ORDER (client 2026-08-31: "the Add File control is relocated from the
   * general order header directly into the Style section … technical packs,
   * design sketches, or specification images belong to the specific garment
   * style").
   *
   * TEXT, NOT AN ORDINAL AND NOT AN ID, and that is the one decision here worth
   * reading twice. `writeChildren` deletes and reinserts every child table
   * wholesale on save, so a uuid PK does not survive — but neither does an
   * ordinal: the screen sends `sno: 0` on every style and the server normalizer
   * renumbers, so the client never knows the final number, and a blank style row
   * dropped by the normalizer shifts every ordinal past it. Files would silently
   * re-point at the WRONG style, which is the failure that has no symptom.
   *
   * `style_ref_no` is what all five sibling children of a style already use —
   * `style_sizes`, `style_coordinates`, `pack_components`, `style_components`,
   * `style_processes` — so this is the sixth member of a family, not a new idea.
   *
   * NULL IS A REAL STATE, not "not set yet": every row saved before this column
   * existed is an order-level document, and the Order Info header keeps a corner
   * for exactly those. A ref that matches no style is demoted back to null
   * server-side rather than dropped, because the object is still sitting in the
   * bucket and dropping the row is the one way to make it unreachable.
   */
  style_ref_no: string | null;
  /**
   * The style's cover picture (0621, user, 2026-09-23). OPTIONAL on purpose:
   * `FileAttachments` has callers that are not a garment order (CAD, T&A
   * approvals, community…) and their rows have no such column. One star per
   * style is `normalizePrimary` in `lib/orders/amendments/style-gallery.ts`.
   */
  is_primary?: boolean;
  /** Printed on the order's reports (0621). Optional for the same reason. */
  print_on_report?: boolean;
};

/* WEBP is what Chrome saves an image as from Google Images, and the spec lists
   JPG, PNG, WEBP and PDF (user, 2026-09-23, screenshot 3026). Left out, a .webp
   was greyed out in the OS dialog and refused on drop. The bucket has no mime
   restriction, and `isImageFile` already counts webp as a picture. */
const DEFAULT_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";

/**
 * The refusal sentence, DERIVED FROM `accept` rather than typed beside it.
 *
 * It used to be the literal "only JPG, PNG and PDF are accepted", which was true
 * for exactly as long as every caller took the default. The moment Order Info
 * restricted itself to PDF (client 2026-08-25 — the buyer's tech pack and
 * nothing else), that string became a message telling the operator their JPG was
 * fine, printed at the point of refusing it. **A hard-coded message beside a
 * configurable rule is a lie waiting for its second caller**, and the `accept`
 * prop had been configurable since the component was written.
 *
 * An unknown mime falls back to its own subtype rather than being dropped, so a
 * caller adding one gets an ugly-but-honest sentence instead of a short one that
 * omits the type they just allowed.
 */
const MIME_WORDS: Record<string, string> = {
  "image/jpeg": "JPG",
  "image/png": "PNG",
  "image/webp": "WEBP",
  "application/pdf": "PDF",
};

function acceptedWords(accepted: string[]): string {
  const words = Array.from(
    new Set(accepted.map((m) => MIME_WORDS[m] ?? (m.split("/").pop() ?? m).toUpperCase())),
  );
  if (words.length === 0) return "no file types";
  if (words.length === 1) return words[0];
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}
/** Seconds. Long enough to open, short enough that a copied link is not a leak. */
const SIGNED_URL_TTL = 60;

function prettySize(bytes: number): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function FileAttachments({
  rows,
  onChange,
  bucket,
  folder,
  accept = DEFAULT_ACCEPT,
  maxSizeMb = 10,
  disabled: ownDisabled,
  label = "Attachments",
  hint = "JPG, PNG, WEBP or PDF — the style sketch, the buyer order sheet, and any approvals.",
  variant = "panel",
  required,
  disabledReason,
  styleRefNo = null,
  primaryToggle = false,
  printToggle = false,
  kinds = ATTACHMENT_KINDS,
  dense = false,
}: {
  /** `panel` only: legend + one-line add row instead of the dashed empty box. */
  dense?: boolean;
  rows: AttachmentRow[];
  onChange: (next: AttachmentRow[]) => void;
  bucket: string;
  /** Path prefix inside the bucket — scope it to the record, e.g. the amendment id. */
  folder: string;
  accept?: string;
  maxSizeMb?: number;
  disabled?: boolean;
  label?: string;
  hint?: string;
  /**
   * Mandatory: hold the cursor while nothing is attached. `cell` ONLY — see the
   * note on that variant for why the other three cannot honour it.
   *
   * ORed with the surrounding `<Field required>` inside `useRequiredHold`, the
   * same call `DataPicker` and `MultiSelect` make, so wrapping this in one
   * cannot silently un-require it and the star and the hold come from one
   * declaration.
   */
  required?: boolean;
  /**
   * Why this control is refusing, when it is `disabled`. `cell` only, where it
   * becomes the trigger's `title`.
   *
   * A disabled control that does not name the field that would turn it on is a
   * dead end the operator has to guess their way out of — the same rule the
   * Process [Click] button beside it states, and the reason `processGateReason`
   * returns a sentence rather than a boolean.
   */
  disabledReason?: string;
  /**
   * The style every file added HERE belongs to (`AttachmentRow.style_ref_no`).
   *
   * STAMPED BY THE COMPONENT, NOT BY THE CALLER, because the caller cannot tell
   * an added row from a kept one — `handleFiles` appends to `rows` and hands the
   * whole array back, and a caller re-stamping the lot would silently re-file
   * every row it was shown. Uploading is the only moment a row's style is
   * decided, so it is decided here.
   *
   * Null (the default) is an ORDER-LEVEL document, which is what the `panel`,
   * `control` and `tiles` callers all produce and what every row saved before
   * 0479 is. So this prop changes nothing for them.
   */
  styleRefNo?: string | null;
  /**
   * A ⭐ PRIMARY TOGGLE ON EVERY PICTURE TILE — which image is the style's cover
   * (user, 2026-09-23: the Order Entry listing's thumbnail, and the one the
   * reports lead with). `tiles` / `cell` only; a PDF never gets one, because a
   * document cannot be a cover (`isImageFile`).
   *
   * OPT-IN, default off, because the column exists only on
   * `garment_order_amendment_files` — a CAD or T&A caller that drew a star
   * would be offering a choice its save path silently drops.
   *
   * ONE PER STYLE, and the style is `style_ref_no`, not "the rows this
   * instance was handed": the Order Info corner is handed the order-level
   * files and a style cell its own, but a caller passing a mixed set must not
   * be able to make starring a Top clear the Bottom's cover. So the toggle
   * clears only same-style rows, then `normalizePrimary` runs over the lot —
   * the same function the save path calls, so the screen and the database
   * cannot disagree about which star survived.
   */
  primaryToggle?: boolean;
  /**
   * A "Print on reports" tick on every picture tile (`print_on_report`) — the
   * images the order's reports print in their "Style images" strip. Opt-in for
   * the same reason as `primaryToggle`. Pictures only: the reports paint an
   * `<img>`, and a flagged PDF would be a promise the print cannot keep.
   */
  printToggle?: boolean;
  /**
   * The document types the per-row kind `<Select>` offers, and the vocabulary
   * an upload's guess is drawn from — defaults to the Garment Order's three.
   * Sample Entry (0686) relabels them Garment Image / Tech Pack: a buyer's tech
   * pack labelled "Buyer Order Sheet" would be the wrong word on every row.
   * Relabel, never add a value — `AttachmentKind` feeds Order Entry's Zod enum,
   * and a fourth member there is a type error in a screen that never sees it. The
   * guess stays the mime type's: an image is the first kind, a PDF the first
   * kind that is not `sketch`.
   */
  kinds?: { value: AttachmentKind; label: string }[];
  /**
   * WHICH HALF OF THE PANEL TO DRAW, so the add control can sit in a field row
   * while the files it adds stay full width (client 2026-08-26, screenshot 2496:
   * "remove this wordings — that add file button field like that Merchand.
   * field, same size of it").
   *
   * `panel` — the whole thing: heading, hint, add button, list, empty state.
   *   The original shape, kept for any caller with a block to fill.
   * `control` — the add button ALONE, `w-full` at field height, for a `<Field>`
   *   cell. No heading and no hint: inside a `<Field>` the label above it is the
   *   heading, and a sentence under a control is the prose the 2026-08-17
   *   de-clutter pass took off every screen.
   * `tiles` — the files as PICTURES, stacked, for a narrow column beside the
   *   fields; nothing at all while there are none. This replaced a `list`
   *   variant on 2026-08-26 (client, screenshot 223756: "no need to thi extra
   *   displaying") — once the sketch was on screen in the header's corner, a
   *   strip repeating its name, size and kind underneath was a second answer to
   *   a question already answered.
   * `cell` — a FIELD, for one row of a child grid: a trigger showing how many
   *   files this row carries, the tiles stacked under it, and nothing else. See
   *   the block comment on the `cell` branch below — it is the only variant that
   *   can be mandatory, and the reason is a keyboard one rather than a visual
   *   one.
   *
   * The two halves are two ELEMENTS, not two components: both are driven by the
   * same `rows`/`onChange`, so nothing is duplicated but the JSX. Only `control`
   * and `cell` mount the hidden `<input type="file">`, so there is exactly one of
   * those per rendered add control.
   */
  variant?: "panel" | "control" | "tiles" | "cell";
}) {
  // A locked record cannot be changed (`LockScope`, field.tsx) — disabled with it.
  const locked = useLocked();
  const disabled = ownDisabled || locked;
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  /** A file is being dragged over the add control — paints the drop ring. */
  const [dragging, setDragging] = useState(false);
  /**
   * THE `cell` CAROUSEL'S VISIBLE FILE (user, 2026-09-23, screenshot 3029:
   * "the files are listing … but we can make it carousel mode").
   *
   * BY KEY, WITH THE INDEX IT HAD, rather than a bare index. The key is what
   * keeps the visible file visible while `rows` changes around it — a star or
   * a print tick hands back a new array, and a bare index would survive that
   * only by coincidence. The index is the fallback for the one change the key
   * cannot survive: removing the visible file, where the carousel stays at
   * that position (clamped) instead of leaping to the cover. Null until the
   * operator pages, which means "the cover" — see `slideIndex`.
   *
   * Declared up here with every other hook: this component returns early per
   * `variant`, and a hook below one of those returns is AGENTS.md's "Hooks
   * above every early return".
   */
  const [slide, setSlide] = useState<{ key: string; index: number } | null>(null);
  /** The PDF whose "Pick image" sheet is open (`primaryToggle` controls only). */
  const [pickFrom, setPickFrom] = useState<AttachmentRow | null>(null);
  /**
   * THE ROWS AS OF THE LAST CHANGE WE MADE. A queued upload lands long after the
   * render that queued it, and two can land before the parent re-renders — so the
   * landing appends to this, not to the `rows` its closure captured, or the second
   * file would overwrite the first.
   */
  const rowsRef = useRef(rows);
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);
  /**
   * EVERY FILE GOES THROUGH THE UPLOAD QUEUE (user 2026-12-02): name, size, bar,
   * sent / left, speed, time left, status, and Retry on a failure — see
   * `components/ui/upload-progress.tsx`. A file becomes a row only once it has
   * landed, so a failed upload never leaves a row pointing at nothing.
   */
  const onUploaded = useCallback(
    (item: UploadItem<AttachmentRow>) => {
      const next = [...rowsRef.current, item.meta];
      rowsRef.current = next;
      onChange(next);
      /* Land the carousel on what was just added — the operator's next
         question is "is that the right file", and the answer should not be
         behind a ›. */
      setSlide({ key: item.meta.key, index: next.length - 1 });
    },
    [onChange],
  );
  const queue = useUploadQueue<AttachmentRow>(onUploaded);
  const busy = queue.active;
  /** Where a touch swipe began; null while no swipe is being tracked. */
  const swipeFrom = useRef<{ x: number; y: number } | null>(null);
  /** A swipe just changed slide — swallow the click that ends it. */
  const swiped = useRef(false);

  /**
   * Read UNCONDITIONALLY — it is a hook — and spread only by `cell`.
   *
   * The other three variants ignore it deliberately rather than by omission: a
   * `<Button>` carries no `data-field-trigger`, so `keyFills` (lib/focus.ts)
   * answers false for every key it has, and a `data-required-empty` on it would
   * refuse the Enter that IS the click that opens the file dialog. That is the
   * unsatisfiable cage AGENTS.md records ("a hold refuses movement and never
   * refuses choosing"), so the marker belongs only where a key can still fill
   * the field.
   */
  const hold = useRequiredHold(!disabled && rows.length === 0, { required, label });

  const accepted = accept.split(",").map((s) => s.trim());
  const maxBytes = maxSizeMb * 1024 * 1024;

  /**
   * OPEN THE FILE DIALOG. While an upload runs, more files join the queue
   * (2026-12-02) — this used to refuse the click until the first had finished.
   *
   * THE BUTTON IS NEVER `disabled` WHILE BUSY (client 2026-09-30,
   * doc/order/budgetupdate.md §4: "uploading … caused active cursor focus to
   * jump unexpectedly to the next form row"). It used to be: the operator
   * picks a file, the dialog closes with focus back on this button, and
   * `busy` then DISABLED the focused button — a browser drops focus from a
   * disabled element to `<body>`, so the next Tab or Enter started from
   * wherever `restoreFocusIfLost` guessed, usually the next row. Refusing the
   * click here keeps the same "one upload at a time" rule without ever
   * taking focus away; `aria-busy` tells a screen reader an upload is running.
   */
  function pickFiles() {
    inputRef.current?.click();
  }

  function handleFiles(files: FileList) {
    setError(null);
    for (const file of Array.from(files)) {
      if (!accepted.includes(file.type)) {
        const words = acceptedWords(accepted);
        setError(
          `${file.name}: only ${words} ${words.includes(" ") ? "are" : "is"} accepted.`,
        );
        continue;
      }
      if (file.size > maxBytes) {
        setError(`${file.name}: over the ${maxSizeMb} MB limit.`);
        continue;
      }
      const ext = file.name.split(".").pop() ?? "bin";
      const path = `${folder}/${crypto.randomUUID()}.${ext}`;
      queue.add(file, bucket, path, {
        key: crypto.randomUUID(),
        // Guessed from the type and never final — the operator can re-label
        // it. A PDF is far more often the order sheet than a sketch.
        doc_kind:
          file.type === "application/pdf"
            ? (kinds.find((k) => k.value !== "sketch")?.value ?? "")
            : (kinds.find((k) => k.value === "sketch")?.value ?? kinds[0]?.value ?? ""),
        file_name: file.name,
        storage_path: path,
        mime_type: file.type,
        size_bytes: file.size,
        /* Decided HERE and nowhere else — see `styleRefNo`. An order-level
           control leaves it null, which is what the three original variants
           all do and what every row predating 0479 holds. */
        style_ref_no: styleRefNo,
      });
    }
  }

  /**
   * DRAG-AND-DROP ONTO THE ADD CONTROL (user, 2026-09-23). The dropped
   * `FileList` goes through `handleFiles` — the SAME accept list, size limit,
   * folder and style stamp the file dialog uses — so a drop can never admit a
   * file the button would have refused. A second upload path with its own
   * checks is how the two would come to disagree.
   *
   * Only a drag carrying FILES is claimed (`types` includes "Files"): a text
   * selection dragged across the row is not ours to swallow. Disabled refuses
   * the drop outright — a disabled control that still takes a drop is a
   * disabled control that is not disabled. Busy no longer does: the file queues.
   */
  const canDrop = !disabled;
  const carriesFiles = (e: DragEvent) =>
    Array.from(e.dataTransfer.types ?? []).includes("Files");
  const dropProps = {
    onDragOver: (e: DragEvent) => {
      if (!canDrop || !carriesFiles(e)) return;
      e.preventDefault(); // without it the browser opens the file in the tab
      e.dataTransfer.dropEffect = "copy";
      if (!dragging) setDragging(true);
    },
    onDragLeave: (e: DragEvent) => {
      // Leaving INTO a child is not leaving — only clear on the real exit.
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      setDragging(false);
    },
    onDrop: (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      setDragging(false);
      if (!canDrop) return;
      const fs = e.dataTransfer.files;
      if (fs && fs.length) handleFiles(fs);
    },
  };
  const dropRing = dragging ? "ring-2 ring-primary ring-offset-1" : undefined;

  /**
   * STAR ONE PICTURE — or un-star it, if it is already the cover (the fallback
   * then applies: `coverOf` takes the first sketch). Same-style rows are
   * cleared first so the clicked tile wins regardless of where it sits in
   * `rows`; `normalizePrimary` alone keeps the LAST star, which would make
   * clicking an earlier tile a no-op. See `primaryToggle`.
   */
  function togglePrimary(row: AttachmentRow) {
    /* PIN THE CAROUSEL FIRST. Before any paging it follows the cover, and
       clearing the star MOVES the cover — the operator would watch the file
       they just un-starred slide away. */
    setSlide({ key: row.key, index: Math.max(0, rows.indexOf(row)) });
    const style = row.style_ref_no?.trim() || "";
    const on = !row.is_primary;
    onChange(
      normalizePrimary(
        rows.map((x) =>
          (x.style_ref_no?.trim() || "") !== style
            ? x
            : { ...x, is_primary: x.key === row.key ? on : false },
        ),
      ),
    );
  }

  /**
   * A PICTURE CUT FROM A PDF BECOMES THE COVER (client 2026-11-30: pick the
   * garment drawing inside the tech pack as the Primary Sample Image). It is
   * uploaded as a new file of the picture kind beside the PDF, starred, and every
   * other star on the same style is cleared — the same rule as `togglePrimary`.
   * The PDF itself is untouched.
   */
  async function addPictureFromPdf(from: AttachmentRow, picture: Blob, pageNo: number) {
    const supabase = createClient();
    const path = `${folder}/${crypto.randomUUID()}.jpg`;
    const { error: upErr } = await supabase.storage
      .from(bucket)
      .upload(path, picture, { upsert: false, contentType: "image/jpeg" });
    if (upErr) throw new Error(upErr.message);
    const style = from.style_ref_no?.trim() || "";
    const base = from.file_name.replace(/\.pdf$/i, "");
    const added: AttachmentRow = {
      key: crypto.randomUUID(),
      doc_kind: kinds.find((k) => k.value === "sketch")?.value ?? kinds[0]?.value ?? "",
      file_name: `${base} p${pageNo}.jpg`,
      storage_path: path,
      mime_type: "image/jpeg",
      size_bytes: picture.size,
      style_ref_no: from.style_ref_no ?? styleRefNo,
      is_primary: true,
    };
    const cleared = rows.map((x) => ((x.style_ref_no?.trim() || "") === style && x.is_primary ? { ...x, is_primary: false } : x));
    onChange(normalizePrimary([...cleared, added]));
    setSlide({ key: added.key, index: rows.length });
    setPickFrom(null);
  }

  function togglePrint(row: AttachmentRow) {
    onChange(
      rows.map((x) => (x.key === row.key ? { ...x, print_on_report: !x.print_on_report } : x)),
    );
  }

  /**
   * WHICH FILE THE CAROUSEL SHOWS: the one the operator paged to; if it has
   * just been removed, whatever now stands at its position (clamped — never an
   * empty slot); and before any paging, the style's COVER (`coverOf`), which
   * is the picture the listing's thumbnail shows for the same style, so the
   * row opens on the same image the list did. A set with no picture opens on
   * its first file.
   */
  const slideIndex = (() => {
    if (!rows.length) return 0;
    if (slide) {
      const at = rows.findIndex((x) => x.key === slide.key);
      return at >= 0 ? at : Math.min(slide.index, rows.length - 1);
    }
    const cover = coverOf(rows);
    return cover ? Math.max(0, rows.indexOf(cover)) : 0;
  })();

  /** Page by `delta`, wrapping at both ends. */
  function go(delta: number) {
    const n = rows.length;
    if (n < 2) return;
    const i = (((slideIndex + delta) % n) + n) % n;
    setSlide({ key: rows[i].key, index: i });
  }

  /** Signed on demand, never held: a stored URL would be dead when it was clicked. */
  async function open(row: AttachmentRow) {
    setError(null);
    const supabase = createClient();
    const { data, error: signErr } = await supabase.storage
      .from(bucket)
      .createSignedUrl(row.storage_path, SIGNED_URL_TTL);
    if (signErr || !data?.signedUrl) {
      setError(signErr?.message ?? "Could not open the file.");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }

  /* THE OS FILE DIALOG, on its own so BOTH add controls can drive it.
     Hidden on purpose: a bare file input is unstyleable, and being field-like to
     nobody it would sit in the tab order doing nothing.
     autofill: exempt -- a file input has no suggestion list */
  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      multiple
      accept={accept}
      className="hidden"
      onChange={(e) => {
        const fs = e.target.files;
        if (fs && fs.length) handleFiles(fs);
        e.target.value = "";
      }}
    />
  );

  /* The "pick an image from this PDF" sheet. Mounted only while open, keyed by
     the file, so each opening starts on page 1 with no box. */
  const picker = pickFrom ? (
    <PdfImagePicker
      key={pickFrom.key}
      bucket={bucket}
      path={pickFrom.storage_path}
      fileName={pickFrom.file_name}
      onClose={() => setPickFrom(null)}
      onPick={(picture, pageNo) => addPictureFromPdf(pickFrom, picture, pageNo)}
    />
  ) : null;
  /** Each file on its way up: name, size, bar, left, speed, time left, Retry. */
  const progress = <UploadProgressList queue={queue} className="mt-1.5" />;
  /** Offered on a PDF tile where the control has a cover to set. */
  const pickImage = primaryToggle && !disabled ? (r: AttachmentRow) => setPickFrom(r) : null;

  /* The hidden input, the add button and the error line — everything the
     `control` variant is, and the top half of `panel`. */
  const addControl = (
    <>
      <Button
        type="button"
        variant="outline"
        size={variant === "control" ? "md" : "sm"}
        data-row-add
        /* BUSY IS NOT DISABLED — see `pickFiles`. */
        disabled={disabled}
        aria-busy={busy || undefined}
        /* The drop zone IS the add button — see `dropProps`. */
        {...dropProps}
        className={cn(variant === "control" && "w-full", dropRing)}
        onClick={pickFiles}
      >
        {busy ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
        ) : (
          <Upload className="h-4 w-4 shrink-0" />
        )}
        {busy ? `Uploading ${queue.items.filter((it) => it.status === "waiting" || it.status === "uploading").length}…` : "+ Add file"}
      </Button>
      {fileInput}
      {picker}
    </>
  );

  /* `size="md"` on the control variant is `h-9 @2xl/editor:h-8` — the SAME
     string `Input` carries, which is what makes it exactly as tall as the
     Merchand. picker beside it at either density. `sm` (h-8) stays for the
     panel, where it is a child-grid add control in a dense band. */
  if (variant === "control") {
    return (
      <>
        {addControl}
        {progress}
        {error && <p className="mt-1 text-xs text-danger">{error}</p>}
      </>
    );
  }

  /* The stacked pictures, shared by `tiles` and `cell` — the SAME element, so a
     file looks and behaves identically whether it hangs beside the header or
     under a style row. Empty renders nothing at all rather than an empty state
     (see `variant`), which is what lets both callers mount it unconditionally. */
  const tileList = rows.length ? (
    <ul className="space-y-1.5">
      {rows.map((r) => (
        <li key={r.key}>
          <AttachmentTile
            row={r}
            bucket={bucket}
            disabled={disabled}
            onOpen={() => open(r)}
            onRemove={() => onChange(rows.filter((x) => x.key !== r.key))}
            onTogglePrimary={primaryToggle ? () => togglePrimary(r) : undefined}
            onTogglePrint={printToggle ? () => togglePrint(r) : undefined}
            onPickImage={pickImage ? () => pickImage(r) : undefined}
          />
        </li>
      ))}
    </ul>
  ) : null;

  if (variant === "tiles") return (
    <>
      {tileList}
      {picker}
    </>
  );

  /**
   * ONE STYLE ROW'S DOCUMENTS (client 2026-08-31): "the Add File control is
   * relocated from the general order header directly into the Style section …
   * this upload field is designated as mandatory before the style profile can be
   * saved". Per style ROW, not per style section.
   *
   * ## IT IS A `data-field-trigger`, AND THAT IS THE WHOLE DESIGN
   *
   * `control` is a `<Button>`, and a button cannot carry this rule. Two separate
   * reasons, and either one alone is fatal:
   *
   *   · **Tab never reaches it.** Tab lands on FIELDS (`isFieldLike`,
   *     lib/focus.ts) and `isRowAdd` is deliberately NOT folded into that
   *     predicate. So `data-required-empty` on a `<Button>` sits on an element
   *     the cursor never stands on, and a hold nothing can land on is not a hold.
   *   · **The hold would refuse the one key that fills the field.** `keyFills`
   *     answers false for every key on a plain BUTTON — so the held cell would
   *     refuse Enter, and Enter on this control is the native click that opens
   *     the file dialog. The operator could neither attach a file nor leave the
   *     cell, and the only way on would be the mouse. That is the exact
   *     unsatisfiable cage AGENTS.md records shipping once already ("a hold
   *     refuses movement and never refuses choosing").
   *
   * `data-field-trigger` fixes both at once and adds nothing else: `isFieldLike`
   * counts it, so Tab stops here; `keyFills` sees `fieldTrigger` and lets ↓
   * through; and `arrowOpensPicker` clicks it on ↓, so ↓ opens the file dialog
   * exactly as it opens a picker's list two cells to the left. One marker, and
   * the field is on the contract every other cell on the row is on.
   *
   * There is one more link in that chain and it is the one worth naming, because
   * a grid row would otherwise break it: `ownsArrowKeys` returns true for
   * anything under a `[data-grid-row]`, so ↓ inside a grid means "next row". It
   * survives because `gridKeyNav` (child-grid.tsx) declines ↓ over a trigger
   * WITHOUT calling `preventDefault`, precisely so the key carries on to
   * `arrowOpensPicker`. Take that decline away and this cell becomes the cage
   * again — held, and with nothing left that opens it.
   *
   * **ENTER OPENS IT TOO — `data-enter-opens` (user 2026-10-16).** This used
   * to say "↓ is the opener, and Enter is not", the picker rule: Enter on a
   * trigger moved to the next field. On an upload that was the surprise the
   * operator reported ("I click the Enter key, it went to the next field") —
   * there is no value here to step past, so Enter is the key reached for. The
   * marker leaves Enter to the button's native click, and `keyFills` lets it
   * through a required hold. Tab still moves on; ↓ still opens.
   *
   * **NO `data-row-add`.** The two markers must not meet on one element: a
   * control that is both a field and a grid's add button would be walked by
   * ↑↓←→ and diffed by `landOnAddedRow`. This is a field that happens to upload;
   * it is not a grid growing a row.
   *
   * ## WHY IT SHOWS A COUNT AND NOT THE FILES
   *
   * A file ROW is an icon, a name, a size, a 176px kind `<Select>` and a remove —
   * ~290px before the name gets a pixel, which is why the Order Info header put
   * the add control in a `<Field>` and the files somewhere else entirely. A grid
   * row is tighter than that header cell, not wider. So the trigger states the
   * count and the pictures stack beneath it at the cell's own width; shrinking
   * that `<Select>` to fit would be sizing a control by its container instead of
   * by its content, which is the mistake `FIELD_WIDTH` exists to stop.
   *
   * The kind `<Select>` therefore does not appear here at all — `doc_kind` stays
   * the mime-type guess, and the correction is remove-and-re-add. That is not new
   * with this variant: it is exactly what `AttachmentTile`'s own note records
   * losing when the strip came off on 2026-08-26, and this variant inherits the
   * remainder rather than creating it.
   *
   * ## "Click", NOT A PLACEHOLDER
   *
   * The empty word matches the Process [Click] button standing beside it on the
   * same line (client 2026-08-29). A blank button is not an unfilled field
   * showing nothing — it is a control with no affordance, and one word means one
   * thing on this line.
   */
  if (variant === "cell") {
    return (
      /* The whole cell is the drop zone — trigger AND the tiles under it — so
         a picture dropped onto the one already there adds beside it rather
         than falling through to the browser, which would open it in the tab
         and throw the unsaved order away. */
      <div {...dropProps} className={cn("space-y-1.5 rounded", dropRing)}>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-field-trigger
          data-enter-opens
          /* The same marker `MultiSelect` sets, so anything reading "is this
             field answered" off the DOM reads one attribute across the app. */
          data-field-empty={rows.length ? "false" : "true"}
          {...hold}
          /* BUSY IS NOT DISABLED — see `pickFiles`. */
          disabled={disabled}
          aria-busy={busy || undefined}
          title={disabled ? disabledReason : undefined}
          aria-label={label}
          className="w-full"
          onClick={pickFiles}
        >
          {busy ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
          ) : (
            <Upload className="h-4 w-4 shrink-0" />
          )}
          {busy
            ? "Uploading"
            : rows.length
              ? `${rows.length} file${rows.length === 1 ? "" : "s"}`
              : "Click"}
        </Button>
        {fileInput}
        {picker}
        {progress}
        {error && <p className="text-xs text-danger">{error}</p>}
        {rows.length > 1 ? carousel() : tileList}
      </div>
    );
  }

  /* `dense`: a hairline-ruled legend (label · hint) with the empty sentence and
     the add button on ONE line beneath — Sample Entry's Product Info, 2026-10-08.
     The default panel is untouched for its other caller. */
  if (dense) {
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.1em] text-muted-foreground after:h-px after:flex-1 after:bg-border">
          {label}
          <span className="font-medium normal-case tracking-normal">· {hint}</span>
        </div>
        {rows.length > 0 && <ul className="space-y-1.5">{rows.map(fileRow)}</ul>}
        <div className="flex flex-wrap items-center gap-2">
          {rows.length === 0 && <span className="text-sm text-muted-foreground">No documents attached.</span>}
          {/* toolbar-size: exempt -- in-editor add control, not a header row */}
          {addControl}
        </div>
        {progress}
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">{label}</h3>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
        {/* `sm`, not `md` — this is a child-grid add control, the dense band
            AGENTS.md's "The header row" exempts.
            toolbar-size: exempt -- in-editor add control, not a header row */}
        {addControl}
      </div>

      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
          No documents attached.
        </p>
      ) : (
        <ul className="space-y-1.5">{rows.map(fileRow)}</ul>
      )}

      {progress}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );

  /**
   * THE `cell` VARIANT PAST ONE FILE: one tile at a time (user, 2026-09-23,
   * screenshot 3029). Stacked, three files made the style row three pictures
   * tall and pushed every style under it down the page; the carousel holds
   * the row at ONE tile whatever the count. One file never gets here — it
   * renders through `tileList` and looks exactly as it always did.
   *
   * ## WHAT ACTS ON WHAT
   *
   * ⭐, "Print on reports" and ✕ are on the tile, so they act on the VISIBLE
   * file and nothing else — there is no way to star a picture you cannot see.
   * The ‹ › and the counter are the carousel's own.
   *
   * ## THE ARROWS ARE ALWAYS PAINTED
   *
   * Not hover-only like the ✕: a hover-only ‹ is a carousel nobody finds, and
   * the other files would be exactly as unreachable as if they were not
   * attached. They stay live on a locked order too — looking is not editing.
   *
   * ## KEYS: OFF THE TAB PATH, AND NO ←/→
   *
   * ‹ › are actions, so `tabIndex={-1}` (AGENTS.md "Tab lands on fields"). And
   * ←/→ are deliberately NOT bound: the cell's trigger sits in a child-grid
   * row, where `gridKeyNav` owns ←/→ for moving between cells. A carousel that
   * claimed them on focus or hover would make the arrows mean "next file" or
   * "next cell" depending on where the pointer happened to rest. Paging is the
   * buttons, the mouse and a swipe.
   *
   * ## SWIPE
   *
   * Touch and pen only — a mouse drag over a picture is the browser's own
   * image drag, and claiming it would fight the drop zone this cell also is.
   * 30px of mostly-horizontal travel pages; less is a tap, and the tap still
   * opens the file. The click that ENDS a swipe is swallowed in the capture
   * phase, or every swipe would also open the lightbox. `touch-pan-y` keeps a
   * vertical drag scrolling the page.
   */
  function carousel() {
    const n = rows.length;
    const r = rows[slideIndex];
    const arrow =
      "absolute top-1/2 z-10 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-surface/90 text-foreground shadow-sm hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
    return (
      <div
        role="group"
        aria-roledescription="carousel"
        aria-label={`${label}: ${slideIndex + 1} of ${n}`}
        className="touch-pan-y"
        onPointerDown={(e: PointerEvent) => {
          if (e.pointerType === "mouse") return;
          swipeFrom.current = { x: e.clientX, y: e.clientY };
          swiped.current = false;
        }}
        onPointerUp={(e: PointerEvent) => {
          const from = swipeFrom.current;
          swipeFrom.current = null;
          if (!from) return;
          const dx = e.clientX - from.x;
          const dy = e.clientY - from.y;
          if (Math.abs(dx) < 30 || Math.abs(dx) <= Math.abs(dy)) return;
          swiped.current = true;
          go(dx < 0 ? 1 : -1);
        }}
        onPointerCancel={() => {
          swipeFrom.current = null;
        }}
        onClickCapture={(e) => {
          if (!swiped.current) return;
          swiped.current = false;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <AttachmentTile
          /* Keyed by file so the tile's signed URL and lightbox state are the
             visible file's, never the previous slide's for a render. */
          key={r.key}
          row={r}
          bucket={bucket}
          disabled={disabled}
          slide
          onOpen={() => open(r)}
          onRemove={() => {
            // Stay at this POSITION — see `slide`.
            setSlide({ key: r.key, index: slideIndex });
            onChange(rows.filter((x) => x.key !== r.key));
          }}
          onTogglePrimary={primaryToggle ? () => togglePrimary(r) : undefined}
          onTogglePrint={printToggle ? () => togglePrint(r) : undefined}
          onPickImage={pickImage ? () => pickImage(r) : undefined}
          overlay={
            <>
              <button
                type="button"
                tabIndex={-1}
                aria-label="Previous file"
                title="Previous file"
                onClick={() => go(-1)}
                className={cn(arrow, "left-1")}
              >
                <ChevronLeft className="h-4 w-4 shrink-0" />
              </button>
              <button
                type="button"
                tabIndex={-1}
                aria-label="Next file"
                title="Next file"
                onClick={() => go(1)}
                className={cn(arrow, "right-1")}
              >
                <ChevronRight className="h-4 w-4 shrink-0" />
              </button>
            </>
          }
        />
        <p
          aria-live="polite"
          className="mt-0.5 text-center text-xs tabular-nums text-muted-foreground"
        >
          {slideIndex + 1} / {n}
        </p>
      </div>
    );
  }

  /** One attached file, shared by the `panel` and `list` variants. */
  function fileRow(r: AttachmentRow) {
    return (
      <AttachmentRowItem
        key={r.key}
        row={r}
        bucket={bucket}
        disabled={disabled}
        kinds={kinds}
        onOpen={() => open(r)}
        onPatch={(patch) =>
          onChange(rows.map((x) => (x.key === r.key ? { ...x, ...patch } : x)))
        }
        onRemove={() => onChange(rows.filter((x) => x.key !== r.key))}
      />
    );
  }
}

/**
 * ONE ATTACHED FILE AS A TILE — the picture itself where there is one, a named
 * chip where there is not, and a remove on both.
 *
 * ## IT IS THE ONLY REPRESENTATION THE FILE HAS
 *
 * The strip that used to list every attachment under the header was removed on
 * 2026-08-26 ("no need to thi extra displaying"), so this is not a preview
 * beside a list — it IS the list. Three things follow, and each is a hole if it
 * is skipped:
 *
 *   · EVERY row gets a tile, not just the sketch. The corner used to render
 *     `sketchPath`, which is the first row whose `doc_kind` is `sketch` — so a
 *     buyer's PDF order sheet would have had no representation anywhere on the
 *     screen at all.
 *   · A picture that cannot paint falls back to the chip (`fallback` on
 *     `SketchThumbnail`), because a file that renders as nothing is a file that
 *     cannot be opened or removed.
 *   · REMOVE LIVES HERE. It was on the strip's row; with the strip gone, an
 *     operator who attached the wrong file would have had no way to detach it.
 *
 * ## WHAT WENT WITH THE STRIP, AND IS NOT REPLACED
 *
 * The per-row kind `<Select>`. `doc_kind` is guessed on upload from the mime
 * type — PDF to `order_sheet`, anything else to `sketch` — and that guess is now
 * final on this screen. It decides which image the header calls the sketch, so a
 * JPG shade card will lead until it is removed and re-added. The correction is
 * remove-and-re-add, which is already this feature's stated way to change WHICH
 * sketch leads where there are several. Putting the Select back means giving it
 * a home that is not a second row — inside the lightbox is the obvious one.
 *
 * `SketchThumbnail` does the signing, the lightbox and the expiry fallback; this
 * adds the chip, the remove and the stacking. Two components rather than one
 * because the page-header chip must not grow controls it has no room for.
 */
const isPdf = (r: AttachmentRow) =>
  (r.mime_type ?? "").toLowerCase() === "application/pdf" || /\.pdf$/i.test(r.file_name ?? "");

/**
 * A PDF TILE SHOWS ITS FIRST PAGE (client 2026-11-30: "the upload dropzone
 * renders a live page thumbnail inside the container"). Same 4:3 box and
 * `object-contain` as a picture tile, so a carousel paging from a sketch to the
 * tech pack does not jump. While the page draws the box holds a quiet pulse;
 * a PDF that cannot be drawn (too big, damaged, no signature) is the chip again.
 */
function PdfFace({
  row: r,
  bucket,
  onOpen,
  fallback,
}: {
  row: AttachmentRow;
  bucket: string;
  onOpen: () => void;
  fallback: ReactNode;
}) {
  const { url, loading } = usePdfThumbnail(bucket, r.storage_path, { width: 240, sizeBytes: r.size_bytes });
  if (!url && !loading) return <>{fallback}</>;
  return (
    <button
      type="button"
      onClick={onOpen}
      title={`${r.file_name} — open`}
      aria-label={`Open ${r.file_name}`}
      className="relative block aspect-[4/3] w-full overflow-hidden rounded border border-border bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- a page drawn in the browser, not an asset
        <img src={url} alt="" className="h-full w-full object-contain" />
      ) : (
        <span aria-hidden className="block h-full w-full animate-pulse bg-surface-muted" />
      )}
      <span className="absolute left-1 top-1 rounded bg-foreground/70 px-1 text-[10px] font-semibold leading-4 text-background">PDF</span>
    </button>
  );
}

function AttachmentTile({
  row: r,
  bucket,
  disabled,
  onOpen,
  onRemove,
  onTogglePrimary,
  onTogglePrint,
  onPickImage,
  slide = false,
  overlay = null,
}: {
  row: AttachmentRow;
  /** A PDF only: open "Pick the sample image" on it (`primaryToggle` controls). */
  onPickImage?: () => void;
  bucket: string;
  disabled?: boolean;
  onOpen: () => void;
  onRemove: () => void;
  /** Present only when the caller opted in (`primaryToggle`). */
  onTogglePrimary?: () => void;
  /** Present only when the caller opted in (`printToggle`). */
  onTogglePrint?: () => void;
  /**
   * ONE SLIDE OF THE `cell` CAROUSEL. Every slide must be the SAME HEIGHT, or
   * paging from a picture to a PDF would make the style row jump under the
   * operator's pointer — which is the growth the carousel exists to stop. So
   * the chip becomes the picture's 4:3 box, and a slide with no print line
   * keeps that line's height as blank space.
   */
  slide?: boolean;
  /** Drawn over the FACE (the picture / chip), not the print line — the ‹ ›. */
  overlay?: ReactNode;
}) {
  /* `isImageFile`, not a bare mime test: the SAME predicate the listing's cover
     and the reports read, so a tile offers a star exactly where the star can
     take effect (it also accepts an older row whose mime was left empty). */
  const isImage = isImageFile(r);
  const primary = !!r.is_primary;
  const print = !!r.print_on_report;

  /* The non-picture face: a PDF, and the fallback for an image whose signature
     has not arrived or has expired. Clicking it opens the file in a new tab
     through the same 60-second signature the name used to use. */
  const chip = (
    <button
      type="button"
      onClick={onOpen}
      title={r.file_name}
      className={cn(
        "flex w-full rounded border border-border bg-surface text-left hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        /* In a slide the name sits between the ‹ › rather than under them —
           `px-7` is the arrows' width plus their inset. */
        slide
          ? "aspect-[4/3] flex-col items-center justify-center gap-1.5 px-7 py-2"
          : "items-center gap-2 px-2 py-2",
      )}
    >
      {r.mime_type === "application/pdf" ? (
        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
      ) : (
        <ImageIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
      )}
      <Truncated
        text={r.file_name}
        className={cn("min-w-0 text-xs", slide ? "max-w-full" : "flex-1")}
      />
    </button>
  );

  return (
    <div>
    {/* The FACE and everything drawn over it. `group` lives here, not on the
        whole tile, so the hover-only ✕ and ☆ answer the picture, and the
        carousel's ‹ › centre on the picture rather than on picture + print
        line. */}
    <div className="group relative">
      {isImage ? (
        <SketchThumbnail
          bucket={bucket}
          path={r.storage_path}
          alt={r.file_name}
          size="lg"
          fallback={chip}
        />
      ) : isPdf(r) ? (
        <PdfFace row={r} bucket={bucket} onOpen={onOpen} fallback={chip} />
      ) : (
        chip
      )}
      {isPdf(r) && onPickImage && (
        /* PICK THE PICTURE OUT OF THE PDF (client 2026-11-30). Always painted,
           not hover-only like the ✕: it is the reason the tech pack is here, and
           a hidden button is one nobody finds. Off the Tab path (an action, not
           a field — "Tab lands on fields"). */
        <button
          type="button"
          tabIndex={-1}
          onClick={onPickImage}
          title="Pick the garment picture from this PDF — it becomes the primary image"
          className="absolute bottom-1 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded border border-border bg-surface/95 px-1.5 py-0.5 text-[11px] font-medium text-primary shadow-sm hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Crop className="h-3 w-3 shrink-0" aria-hidden />
          Pick image
        </button>
      )}
      {!disabled && (
        /* ON HOVER AND ON FOCUS, never permanently: at 144px the tile is mostly
           picture and a standing ✕ sits on top of it. `focus-visible` is the half
           that keeps it reachable without a mouse — the ✕ is a button, so Tab
           steps over it by the standing contract, but a screen reader and
           keyboard focus still find it in document order.

           `data-row-remove` is the marker Ctrl+Del steers by inside a child
           grid. There is no grid row here, so it does nothing today; it costs
           nothing and it is the name this app gives this button everywhere. */
        <button
          type="button"
          data-row-remove
          aria-label={`Remove ${r.file_name}`}
          title={`Remove ${r.file_name}`}
          onClick={onRemove}
          className="absolute right-1 top-1 rounded border border-border bg-surface/90 p-1 text-muted-foreground opacity-0 shadow-sm transition-opacity hover:text-danger focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover:opacity-100"
        >
          <Trash2 className="h-3.5 w-3.5 shrink-0" />
        </button>
      )}
      {isImage && onTogglePrimary && (
        /* ⭐ PRIMARY — the style's cover (see `primaryToggle`). The mirror of the
           ✕ in the opposite corner, with one difference that is the point: once
           it is ON it stays painted, because "which picture is the cover" is a
           state the operator has to be able to READ, not only set. Off, it
           appears on hover and focus like the ✕.

           A BUTTON, NOT A CHECKBOX, and that is the keyboard contract rather
           than a style: an `<input type="checkbox">` is `isFieldLike`
           (lib/focus.ts), so Tab would start stopping on every picture of every
           style row. Tab lands on FIELDS; this is an action. `aria-pressed`
           gives a screen reader the on/off a checkbox would have. Disabled (a
           locked or read-only order) keeps the painted star as a plain badge. */
        <button
          type="button"
          aria-pressed={primary}
          aria-label={primary ? `${r.file_name} is the cover — clear` : `Make ${r.file_name} the cover`}
          title={primary ? "Primary picture — click to clear" : "Make this the primary picture"}
          disabled={disabled}
          onClick={onTogglePrimary}
          className={cn(
            "absolute left-1 top-1 rounded border border-border bg-surface/90 p-1 shadow-sm transition-opacity focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
            primary
              ? "text-warning opacity-100"
              : "text-muted-foreground opacity-0 hover:text-warning group-hover:opacity-100 disabled:hidden",
          )}
        >
          <Star className={cn("h-3.5 w-3.5 shrink-0", primary && "fill-current")} />
        </button>
      )}
      {overlay}
    </div>
      {isImage && onTogglePrint && (
        /* PRINT ON REPORTS, under the picture rather than on it: an overlay
           appears on hover, and whether a picture prints is a state that has to
           be readable at a glance down a column of styles. A button with
           `role="checkbox"` for the same Tab reason as the star — it reads as a
           tick box and is announced as one, and it is not a field.
           152px (the style cell) fits the icon + "Print on reports" at text-xs;
           `Truncated` is not needed for a fixed three-word label. */
        <button
          type="button"
          role="checkbox"
          aria-checked={print}
          disabled={disabled}
          onClick={onTogglePrint}
          className="mt-0.5 flex items-center gap-1 rounded px-0.5 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60"
        >
          {print ? (
            <CheckSquare className="h-3.5 w-3.5 shrink-0 text-primary" />
          ) : (
            <Square className="h-3.5 w-3.5 shrink-0" />
          )}
          Print on reports
        </button>
      )}
      {slide && onTogglePrint && !isImage && (
        /* A PDF slide has no print line; its height stays so the row does not
           jump when paging onto it. `mt-0.5` + the 16px line the button draws. */
        <div aria-hidden className="mt-0.5 h-4" />
      )}
    </div>
  );
}

/**
 * ONE ATTACHED FILE AS A ROW — a thumbnail where there is a picture, a file icon
 * where there is not, the name, the size, the kind and a remove.
 *
 * ONLY THE `panel` VARIANT DRAWS THESE NOW. The section that used them moved to
 * `AttachmentTile` above on 2026-08-26; this is the block shape, kept for a
 * caller with a whole row to fill.
 *
 * ## WHY IT IS A COMPONENT AND NOT A `map` CALLBACK
 *
 * It calls `useSignedUrl`, and a hook cannot run inside a callback. That is the
 * whole reason for the split; nothing about the row changed shape.
 *
 * ## THE THUMBNAIL IS THE POINT
 *
 * Mime type used to choose between two ICONS — a page or a picture — which told
 * the operator what KIND of file it was and nothing about which one. An order
 * carries one sketch and one order sheet, so "it is an image" was never the
 * question; "is it the right image" was. `useSignedUrl` is the same hour-long
 * signature the corner tile uses, imported rather than re-derived.
 *
 * IT FALLS BACK RATHER THAN BREAKING: no signature yet, a signature that has
 * expired (`broken`), or a PDF all render the icon. Nothing here can paint a
 * broken-image glyph.
 */
function AttachmentRowItem({
  row: r,
  bucket,
  disabled,
  kinds,
  onOpen,
  onPatch,
  onRemove,
}: {
  row: AttachmentRow;
  bucket: string;
  disabled?: boolean;
  kinds: { value: AttachmentKind; label: string }[];
  onOpen: () => void;
  onPatch: (patch: Partial<AttachmentRow>) => void;
  onRemove: () => void;
}) {
  const isImage = r.mime_type.startsWith("image/");
  const { url, broken, onBroken } = useSignedUrl(bucket, isImage ? r.storage_path : null);

  return (
    <li
      /* `flex-wrap` SO A NARROW PANE FOLDS INSTEAD OF CRUSHING. The row is a
         thumbnail + name + size + a `w-44` kind Select + remove, which needs
         ~290px before the name gets a pixel. Wrapping puts the name on the
         first line and the Select on the second; without it the name truncates
         to nothing while the Select keeps its declared width. */
      className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-2.5 py-2"
    >
      {url && !broken ? (
        <button
          type="button"
          onClick={onOpen}
          title="Open this file"
          aria-label={`Open ${r.file_name}`}
          className="h-8 w-8 shrink-0 overflow-hidden rounded border border-border bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a signed URL
              from a private bucket is not a static asset and cannot be optimised
              by next/image without routing the credentials through the loader. */}
          <img
            src={url}
            alt=""
            className="h-full w-full object-cover"
            onError={onBroken}
          />
        </button>
      ) : r.mime_type === "application/pdf" ? (
        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
      ) : (
        /* An image whose signature has not arrived, or has expired. The icon is
           the fallback rather than a broken-image glyph or an empty box. */
        <ImageIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
      )}
      {/* `max-w-64`, NOT `flex-1`. Growing was what spread one filename across
         the whole pane and left ~700px of gap before the size (client
         2026-08-26). A cap plus `Truncated` gives the same protection from a
         long name with none of the stretch — and the ellipsis stays readable,
         which is the standing rule that a cut-off value must be reachable. */}
      <button
        type="button"
        onClick={onOpen}
        className="min-w-0 max-w-64 text-left text-sm text-foreground hover:underline"
      >
        <Truncated text={r.file_name} className="block" />
      </button>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
        {prettySize(r.size_bytes)}
      </span>
      <Select
        aria-label="Document type"
        className="w-44 shrink-0"
        value={r.doc_kind}
        disabled={disabled}
        onChange={(e) => onPatch({ doc_kind: e.target.value as AttachmentKind | "" })}
      >
        <option value=""></option>
        {kinds.map((k) => (
          <option key={k.value} value={k.value}>
            {k.label}
          </option>
        ))}
      </Select>
      {/* `data-row-remove` so Ctrl+Del reaches it from the row's Select,
          the affordance every child-grid row already carries. */}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        data-row-remove
        disabled={disabled}
        aria-label={`Remove ${r.file_name}`}
        className="shrink-0 text-muted-foreground hover:text-danger"
        onClick={onRemove}
      >
        <Trash2 className="h-4 w-4 shrink-0" />
      </Button>
    </li>
  );
}
