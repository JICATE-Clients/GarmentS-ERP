"use server";

/**
 * Sample Costing — server actions (0688 / 0689).
 *
 * NO TYPE RE-EXPORTS from this file: a `"use server"` module that re-exports a
 * type crashes at runtime with "X is not defined" while tsc passes it. Types
 * live in ./types.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { RateBenchmarks, RateKind } from "./benchmarks";
import { createClient } from "@/lib/supabase/server";
import { can, getAppUser } from "@/lib/auth/server";
import { writeAudit } from "@/lib/audit";
import { getApprovalPanel } from "@/lib/approvals/actions";
import { cancelRun, getRunForSubject } from "@/lib/approvals/service";
import { WORKFLOWS } from "@/lib/approvals/workflows";
import {
  costingDraftSchema,
  costingProblems,
  isDeletableStatus,
  isRevisableStatus,
  summaryOf,
  toCostingPayload,
  type CostingDraft,
  type CostingRecord,
  type CostingStatus,
  type RevisionRow,
} from "./types";
import { getCostingRevisionSources, getQuoteExchangeRate, getSampleCostingRecord } from "./service";
import { quoteCurrencyCodes } from "./currency-codes";
import { revisionForCosting } from "@/lib/sales/sample-revisions/service";

type SaveResult = { ok: true; id: string; code: string | null; version: number } | { ok: false; error: string };
type ActionResult = { ok: true } | { ok: false; error: string };

const LIST_PATH = "/sales/sample-costing";

/**
 * Save the sheet — or, with `parentId` and no `id`, save it as the next
 * revision of `parentId` (0688: same Costing No, version + 1, the parent
 * superseded in the same transaction).
 *
 * THE DRAFT IS CHECKED HERE AGAIN with the screen's own `costingProblems`, and
 * the summary snapshot is computed HERE — the client never supplies a figure.
 */
export async function saveSampleCosting(
  id: string | null,
  draft: CostingDraft,
  opts: { isDraft: boolean; parentId?: string | null },
): Promise<SaveResult> {
  if (!(await can("sales", id ? "edit" : "create")) && !(await can("sales", "edit"))) {
    return { ok: false, error: "Forbidden" };
  }
  const parsed = costingDraftSchema.safeParse(draft);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const problem = costingProblems(parsed.data, { draft: opts.isDraft })[0];
  if (problem) return { ok: false, error: problem.message };

  /* A SAMPLE REVISION'S PROPOSED COSTING (0716) is frozen only while the
     revision is with the MD. Its old FIELD SCOPE (`costingRevisionProblem`,
     "does not open Fabric & Yarn Spec") is NO LONGER APPLIED (user 2026-10-14):
     the costing changes through its own Revise now (0725), and Sample Revision
     is for Sample Info — so a costing field is never refused by a module name.
     It refused every fabric edit on SMP-REV/26-27/0001, raised with the retired
     "Costing & Price" module, whose scope no longer opened fabrics at all. */
  if (id) {
    const rev = await revisionForCosting(id);
    if (rev && rev.status !== "draft") {
      return { ok: false, error: `Sample Revision ${rev.revision_code} is with the MD — nothing in it can change until it is decided.` };
    }
  }

  const supabase = await createClient();

  /* AN UNDER PROGRESS COSTING IS NEVER SAVED OVER — A CHANGE IS THE NEXT REV (user 2026-11-03:
     "costing rev is not updating"). Under Progress means the quote is WITH THE BUYER, so an
     edit to it is a counter-offer: spec v8 §8.1, "each counter-offer = Revise → Rev N+1". The
     pencil used to save over the open Rev (audit: CST/26-27/0010 and 0012 Rev 2 "updated" on
     2026-11-03), so the Rev never moved and the quote the buyer actually holds was lost. Here,
     not in the screen, so no editor can save over a sent quote. A Draft still saves in place
     (the buyer has not seen it), and so does "Save as draft" — that is not a quote. */
  if (id && !opts.isDraft) {
    const { data: cur, error: curError } = await supabase.from("cost_sheets").select("status, is_draft").eq("id", id).maybeSingle();
    if (curError) return { ok: false, error: curError.message };
    const stored = cur as { status: string; is_draft: boolean | null } | null;
    if (stored?.status === "submitted" && !stored.is_draft) {
      opts = { ...opts, parentId: id };
      id = null;
    }
  }

  const payload = toCostingPayload(parsed.data, { isDraft: opts.isDraft, parentId: id ? null : (opts.parentId ?? null) });
  const { data, error } = await supabase.rpc("save_sample_costing", { p_id: id, p: payload });
  if (error) return { ok: false, error: error.message };
  const out = data as { id: string; code: string | null; version: number } | null;
  if (!out?.id) return { ok: false, error: "The costing was not saved." };
  // 0695: the Overheads / Price & quote "+ Add" rows ride beside the RPC, not inside it.
  // 0941: the sheet's screen, Direct or Calculated — beside the RPC too, like the extras.
  const { error: extrasError } = await supabase
    .from("cost_sheets")
    .update({ extra_charges: payload.extras, costing_mode: parsed.data.header.costing_mode })
    .eq("id", out.id);
  if (extrasError) return { ok: false, error: `The costing was saved but its extra charges were not: ${extrasError.message}` };

  await writeAudit({
    action: opts.parentId && !id ? "sample_costing.revised" : id ? "sample_costing.updated" : "sample_costing.created",
    entityType: "cost_sheet",
    entityId: out.id,
  });
  revalidatePath(LIST_PATH);
  return { ok: true, id: out.id, code: out.code, version: out.version };
}

export async function loadSampleCosting(
  id: string,
): Promise<{ ok: true; record: CostingRecord; revisions: RevisionRow[] } | { ok: false; error: string }> {
  if (!(await can("sales", "view"))) return { ok: false, error: "Forbidden" };
  try {
    const record = await getSampleCostingRecord(id);
    if (!record) return { ok: false, error: "This costing no longer exists." };
    /* The SAME loader the Reports page reads its history from, so the editor's
       Revisions tab and the report cannot disagree. It throws on a failed read
       (caught below) rather than answering "never revised". */
    const sources: RevisionRow[] = record.code ? await getCostingRevisionSources(record.code) : [];
    const revisions: RevisionRow[] = sources.length
      ? sources
      : [
          {
            id: record.id,
            version: record.version,
            status: record.status,
            target_fob: null,
            currency_code: record.draft.header.currency_code,
            is_draft: record.is_draft,
            costing_date: null,
            computed_fob: null,
            profit_loss_pct: null,
          },
        ];
    return { ok: true, record, revisions };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not load the costing." };
  }
}

/** What a new Costing No would be — a PREDICTION for the read-only box. */
export async function previewCostingNo(on: string | null): Promise<string | null> {
  if (!(await can("sales", "create"))) return null;
  const supabase = await createClient();
  const { data } = await supabase.rpc("peek_sample_number", { p_series: "CST", p_on: on && on.trim() ? on : null });
  return typeof data === "string" ? data : null;
}

/**
 * SEND TO BUYER — Draft → Under Progress (0725, spec v8 §8.1; user 2026-10-14:
 * "the costing is created and handled directly by the MD, an internal MD
 * Approval Pending state is unnecessary"). NO APPROVAL RUN: the decision that
 * makes a costing Approved is the buyer's, recorded by `recordCustomerDecision`.
 *
 * REVERSES the same morning's "every costing → MD" (client: "each costing need
 * an approval"), which itself replaced 0688's ≥ 20 % auto-approve. Restoring an
 * internal gate needs a new client decision. The margin floor survives as the
 * red warning on the sheet, and the lowest margin is still stamped here,
 * recomputed from the STORED sheet, never taken from the screen.
 */
export async function submitSampleCosting(
  id: string,
): Promise<{ ok: true; outcome: "under_progress"; lowest: number | null } | { ok: false; error: string }> {
  if (!(await can("sales", "edit"))) return { ok: false, error: "Forbidden" };
  const record = await getSampleCostingRecord(id).catch(() => null);
  if (!record) return { ok: false, error: "This costing no longer exists." };
  if (record.status !== "draft") {
    return { ok: false, error: record.status === "submitted" ? "This costing is already with the buyer (Under Progress)." : `This costing is ${record.status}.` };
  }
  if (record.is_draft) return { ok: false, error: "Save the costing (not as a draft) before sending it to the buyer." };
  // A SAMPLE REVISION'S PROPOSED COSTING GOES TO THE MD WITH ITS REVISION. The
  // editor hid Submit for it; since 2026-10-14 the list sends too, so the rule
  // lives here, where every door meets it.
  const rev = await revisionForCosting(id).catch(() => null);
  if (rev) return { ok: false, error: `This costing belongs to Sample Revision ${rev.revision_code} — send it to the MD from that revision.` };
  const problem = costingProblems(record.draft)[0];
  if (problem) return { ok: false, error: problem.message };

  const summary = summaryOf(record.draft);
  const me = (await getAppUser())?.id ?? null;
  const now = new Date().toISOString();
  const s = await createClient();

  const { data: moved, error: upErr } = await s
    .from("cost_sheets")
    .update({ status: "submitted", submitted_at: now, submitted_by: me, profit_loss_pct: summary.lowestMarginPct })
    .eq("id", id)
    .eq("status", "draft")
    .select("id");
  if (upErr) return { ok: false, error: upErr.message };
  if (!moved?.length) return { ok: false, error: "This costing changed while you were looking at it — reopen it and try again." };

  await writeAudit({ action: "sample_costing.sent_to_buyer", entityType: "cost_sheet", entityId: id });
  revalidatePath(LIST_PATH);
  return { ok: true, outcome: "under_progress", lowest: summary.lowestMarginPct };
}

/**
 * REVISE — the costing's own button again (0725, spec v8 §1 / §8.1: "Revise"
 * for the quotation, "Revision" only for plans and Sample Info). Copies the
 * STORED sheet into version + 1 under the same Costing No; the database
 * supersedes the parent and starts the new one Under Progress (from Under
 * Progress or Approved — the negotiation continues) or Draft (from Rejected —
 * "Re-open as New Draft"). The superseded parent is the V0 the buyer saw.
 */
export async function reviseSampleCosting(id: string): Promise<SaveResult> {
  if (!(await can("sales", "edit"))) return { ok: false, error: "Forbidden" };
  const record = await getSampleCostingRecord(id).catch(() => null);
  if (!record) return { ok: false, error: "This costing no longer exists." };
  if (!isRevisableStatus(record.status)) {
    return { ok: false, error: `A ${record.status} costing is not revised — ${record.status === "draft" ? "edit it directly" : "open the latest revision"}.` };
  }
  return saveSampleCosting(null, record.draft, { isDraft: false, parentId: id });
}

/**
 * CUSTOMER APPROVED / CUSTOMER REJECTED — the buyer's answer to an Under
 * Progress quote, recorded by the merchandiser (0725, spec v8 §8.1: "Status
 * changes to Approved ONLY when customer confirms acceptance via email").
 *
 * Approved stamps `approved_at` — the fact 0725's `sample_is_approved` reads, so
 * the SMP locks and STAYS locked while a later Revise re-negotiates the price.
 * Rejected needs the buyer's reason (§9.2 "View Rejection Reason"), kept in
 * `decision_remark`. Neither is reversible here: Revise opens the next version.
 */
export async function recordCustomerDecision(
  id: string,
  decision: "approved" | "rejected",
  remark: string,
): Promise<ActionResult> {
  if (!(await can("sales", "edit"))) return { ok: false, error: "Forbidden" };
  const note = remark.trim();
  if (decision === "rejected" && !note) return { ok: false, error: "Say why the buyer declined — it is shown on the Rejected tab." };
  const record = await getSampleCostingRecord(id).catch(() => null);
  if (!record) return { ok: false, error: "This costing no longer exists." };
  if (record.status !== "submitted") {
    return { ok: false, error: `Only an Under Progress costing takes the buyer's answer (this one is ${record.status}).` };
  }
  const me = (await getAppUser())?.id ?? null;
  const now = new Date().toISOString();
  const s = await createClient();
  const patch =
    decision === "approved"
      ? { status: "approved", approved_at: now, approved_by: me, decided_at: now, decided_by: me, decision_remark: note || null }
      : { status: "rejected", decided_at: now, decided_by: me, decision_remark: note };
  const { data: moved, error } = await s.from("cost_sheets").update(patch).eq("id", id).eq("status", "submitted").select("id");
  if (error) return { ok: false, error: error.message };
  if (!moved?.length) return { ok: false, error: "This costing changed while you were looking at it — reopen it and try again." };
  await writeAudit({ action: `sample_costing.customer_${decision}`, entityType: "cost_sheet", entityId: id });
  revalidatePath(LIST_PATH);
  return { ok: true };
}

/** The MD's Approve / Request Rework bar, for the editor.
 *  `mine` = this user sent the run; the editor then offers no decision — a
 *  Super Admin's override would otherwise approve their own costing from the
 *  sheet they just submitted (client 2026-10-14, the Fabric Plan's twin).
 *  The decision is made from the Approvals queue. */
export async function getCostingApproval(id: string) {
  if (!(await can("sales", "view"))) return { run: null, verdict: null, timeline: [], names: {}, mine: false };
  const [panel, me] = await Promise.all([getApprovalPanel(WORKFLOWS.sample_costing.subjectTable, id), getAppUser()]);
  return { ...panel, mine: !!panel.run && !!me && panel.run.requested_by === me.id };
}

export async function deleteSampleCosting(id: string): Promise<ActionResult> {
  if (!(await can("sales", "delete"))) return { ok: false, error: "Forbidden" };
  const supabase = await createClient();
  const { data: row } = await supabase.from("cost_sheets").select("status").eq("id", id).maybeSingle();
  if (row && !isDeletableStatus(row.status as CostingStatus)) {
    return { ok: false, error: `Only a Draft or Under Progress costing can be deleted — this one is ${row.status}; revise it instead.` };
  }
  /* AN UNDER PROGRESS COSTING MAY HOLD AN OPEN APPROVAL (the margin-floor run, 0688). It is
     cancelled first, so nobody is left with a request for a costing that no longer exists;
     a run that will not cancel keeps the costing rather than orphaning the request. */
  if (row?.status === "submitted") {
    const run = await getRunForSubject(WORKFLOWS.sample_costing.subjectTable, id).catch(() => null);
    if (run && run.status === "in_progress") {
      try {
        await cancelRun(run.id, "Costing deleted");
      } catch (e) {
        return { ok: false, error: `Its approval could not be cancelled, so it was not deleted: ${e instanceof Error ? e.message : String(e)}` };
      }
    }
  }
  const { error, count } = await supabase.from("cost_sheets").delete({ count: "exact" }).eq("id", id);
  if (error?.code === "23503") {
    return { ok: false, error: "A quote or a later revision points at this costing, so it cannot be deleted." };
  }
  if (error) return { ok: false, error: error.message };
  if (!count) return { ok: false, error: "This costing was not deleted — it may already be gone." };
  await writeAudit({ action: "sample_costing.deleted", entityType: "cost_sheet", entityId: id });
  revalidatePath(LIST_PATH);
  return { ok: true };
}

/**
 * "Fetch exchange rate" — ₹ per one unit of `currency` on the costing date.
 *
 * THE REGISTER FIRST, THE MARKET WHEN IT IS EMPTY (user 2026-10-16: "fetch the
 * exchange rate instead of [typing it in] — there is no option in master, so do
 * it now"). Master Data's Quotes / Orders register holds no rows, so the button
 * used to answer "type the rate" every time. A rate the business HAS entered
 * still wins — it is the rate they quote at — and only a miss goes outside:
 *
 *  1. Frankfurter (api.frankfurter.dev) — the European Central Bank's daily
 *     reference rates, free, no key, and DATED: a costing dated last month gets
 *     last month's rate, not today's.
 *  2. open.er-api.com — current rates for the currencies the ECB does not
 *     publish (AED, SAR …). Undated, and the toast says so.
 *
 * Only the two currency codes leave the server. The answer is rounded to 4dp,
 * the precision the rate box keeps.
 */
export async function fetchQuoteRate(
  currency: string,
  onDate: string | null,
): Promise<
  { ok: true; rate: number; effectiveFrom: string | null; source: string } | { ok: false; error: string }
> {
  if (!(await can("sales", "view"))) return { ok: false, error: "Forbidden" };
  if (currency === "INR") return { ok: true, rate: 1, effectiveFrom: null, source: "INR" };
  const code = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return { ok: false, error: `"${currency}" is not a currency code.` };
  try {
    const hit = await getQuoteExchangeRate(code, onDate);
    if (hit) return { ok: true, rate: hit.rate, effectiveFrom: hit.effectiveFrom, source: "the Quotes / Orders register" };
  } catch {
    // An unreadable register is not a reason to refuse — the market still answers.
  }
  const live = await marketRateToInr(code, onDate);
  if (live) return { ok: true, ...live };
  return {
    ok: false,
    error: `Could not fetch a ${code} rate right now — check the connection, or type the rate.`,
  };
}

/**
 * The Currency master's codes, for the Quoted FOB card's "show in" switch (user
 * 2026-10-22). Loaded by the card itself, so none of the screens that draw the cost
 * sheet has to carry the list in.
 */
export async function listQuoteCurrencies(): Promise<{ ok: true; codes: string[] } | { ok: false; error: string }> {
  if (!(await can("sales", "view"))) return { ok: false, error: "Forbidden" };
  const s = await createClient();
  const { data, error } = await s.from("currencies").select("code").order("code");
  if (error) return { ok: false, error: `Could not load currencies: ${error.message}` };
  return { ok: true, codes: quoteCurrencyCodes((data ?? []) as { code: string | null }[]) };
}

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

/**
 * TODAY'S rate for the Quoted FOB card's "show in" switch (user 2026-10-22: "choose
 * EUR — show the exchange rate of today"). Straight to the market, NOT through the
 * Quotes / Orders register `fetchQuoteRate` prefers: that register holds the rate the
 * business last QUOTED at, which can be weeks old, and the question here is what the
 * costing is worth in that currency now. A view only — nothing is stored.
 */
export async function fetchTodayRate(
  currency: string,
): Promise<{ ok: true; rate: number; effectiveFrom: string | null; source: string } | { ok: false; error: string }> {
  if (!(await can("sales", "view"))) return { ok: false, error: "Forbidden" };
  const code = currency.trim().toUpperCase();
  if (code === "INR") return { ok: true, rate: 1, effectiveFrom: null, source: "INR" };
  if (!/^[A-Z]{3}$/.test(code)) return { ok: false, error: `"${currency}" is not a currency code.` };
  const live = await marketRateToInr(code, null);
  return live ? { ok: true, ...live } : { ok: false, error: `Could not fetch today's ${code} rate — check the connection.` };
}

/** ₹ per one `code` from the public sources above, or null when neither answers. */
async function marketRateToInr(
  code: string,
  onDate: string | null,
): Promise<{ rate: number; effectiveFrom: string | null; source: string } | null> {
  // A future or blank date asks for the latest; a past one for that day.
  const today = new Date().toISOString().slice(0, 10);
  const day = onDate && /^\d{4}-\d{2}-\d{2}$/.test(onDate) && onDate < today ? onDate : "latest";
  const get = async (url: string) => {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(6000) });
    return res.ok ? ((await res.json()) as Record<string, unknown>) : null;
  };
  try {
    const j = await get(`https://api.frankfurter.dev/v1/${day}?from=${code}&to=INR`);
    const rate = (j?.rates as Record<string, number> | undefined)?.INR;
    if (typeof rate === "number" && rate > 0) {
      return { rate: round4(rate), effectiveFrom: typeof j?.date === "string" ? j.date : null, source: "the ECB reference rate" };
    }
  } catch {
    // fall through to the second source
  }
  try {
    const j = await get(`https://open.er-api.com/v6/latest/${code}`);
    const rate = (j?.rates as Record<string, number> | undefined)?.INR;
    if (j?.result === "success" && typeof rate === "number" && rate > 0) {
      return { rate: round4(rate), effectiveFrom: null, source: "today's market rate" };
    }
  } catch {
    // neither answered
  }
  return null;
}

/**
 * THE STYLE'S FILES, EDITED FROM THE COSTING (user 2026-11-27: "it's replacing — see
 * Order Entry's file upload"). The costing's Files cell is the same control as Sample
 * Entry's and Order Entry's: any number of files, ★ the cover, "Print on reports" for
 * what this sheet, its Quotation and its reports show. The costing has no Save of its
 * own for these rows, so each change is written as it is made.
 *
 * DIFFED BY STORAGE PATH, NOT DELETED AND RE-INSERTED: a removed file loses its row
 * (the object stays in the bucket, as `FileAttachments` records), a kept file has its
 * order and flags updated, a new one is inserted. A delete-then-insert that failed
 * half-way would leave the style with no files at all.
 */
const styleFilesInput = z.array(
  z.object({
    doc_kind: z.enum(["sketch", "order_sheet", ""]),
    file_name: z.string().max(300),
    storage_path: z.string().regex(/^sample\/[\w-]+\/[\w-]+\.\w+$/, "A file outside the sample folders."),
    mime_type: z.string().max(120),
    size_bytes: z.number().nonnegative(),
    is_primary: z.boolean().optional(),
    print_on_report: z.boolean().optional(),
  }),
).max(40);

export async function saveStyleFiles(styleId: string, rows: z.input<typeof styleFilesInput>): Promise<ActionResult> {
  if (!(await can("sales", "edit"))) return { ok: false, error: "You do not have permission to change sample files." };
  const p = styleFilesInput.safeParse(rows);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Those files could not be read." };
  const s = await createClient();
  const { data: held, error: readErr } = await s.from("sample_style_files").select("id, storage_path").eq("style_id", styleId);
  if (readErr) return { ok: false, error: `Could not read the style's files: ${readErr.message}` };
  const byPath = new Map((held ?? []).map((f) => [f.storage_path as string, f.id as string]));
  const wanted = new Set(p.data.map((f) => f.storage_path));
  const gone = (held ?? []).filter((f) => !wanted.has(f.storage_path as string)).map((f) => f.id as string);
  if (gone.length) {
    const { error } = await s.from("sample_style_files").delete().in("id", gone);
    if (error) return { ok: false, error: `Could not remove a file: ${error.message}` };
  }
  for (const [i, f] of p.data.entries()) {
    const row = {
      sno: i + 1,
      // The control's `order_sheet` slot is stored `tech_pack` (Sample Entry's mapping).
      doc_kind: f.doc_kind === "order_sheet" ? "tech_pack" : f.doc_kind || null,
      file_name: f.file_name,
      mime_type: f.mime_type || null,
      size_bytes: f.size_bytes,
      is_primary: !!f.is_primary,
      print_on_report: !!f.print_on_report,
    };
    const id = byPath.get(f.storage_path);
    const { error } = id
      ? await s.from("sample_style_files").update(row).eq("id", id)
      : await s.from("sample_style_files").insert({ ...row, style_id: styleId, storage_path: f.storage_path });
    if (error) return { ok: false, error: `Could not save ${f.file_name}: ${error.message}` };
  }
  await writeAudit({ action: "sample_style_files.saved_from_costing", entityType: "sample_style", entityId: styleId, metadata: { files: p.data.length } });
  revalidatePath("/sales/sample-costing");
  revalidatePath("/sales/sample-entry");
  return { ok: true };
}

/**
 * PAST RATES FOR THE RATE ALERTS (plan Part C, 0944). One `costing_rate_benchmarks`
 * call per kind, for the ids the sheet on screen uses, leaving that sheet itself
 * out. Read through the caller's own RLS (the function is security invoker). A
 * failure returns no benchmarks — the alerts are advice, never a reason a costing
 * cannot be typed.
 */
export async function getRateBenchmarks(
  ids: { fabric: string[]; trim: string[]; process: string[] },
  exclude: string | null,
): Promise<RateBenchmarks> {
  const out: RateBenchmarks = { fabric: {}, trim: {}, process: {} };
  if (!(await can("sales", "view"))) return out;
  const supabase = await createClient();
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  await Promise.all(
    (Object.keys(out) as RateKind[]).map(async (kind) => {
      const list = [...new Set(ids[kind].filter((x) => uuid.test(x)))].slice(0, 200);
      if (!list.length) return;
      const { data, error } = await supabase.rpc("costing_rate_benchmarks", {
        p_kind: kind,
        p_ids: list,
        p_exclude: exclude && uuid.test(exclude) ? exclude : null,
      });
      if (error) return;
      for (const r of (data ?? []) as { ref_id: string; n: number; median: number; lo: number; hi: number; last_rate: number; last_code: string | null }[]) {
        out[kind][r.ref_id] = { n: Number(r.n), median: Number(r.median), lo: Number(r.lo), hi: Number(r.hi), last: Number(r.last_rate), lastCode: r.last_code };
      }
    }),
  );
  return out;
}
