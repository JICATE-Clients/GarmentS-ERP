"use client";

import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileText, LayoutGrid, Plus, Store, User, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Field, FieldRow } from "@/components/ui/field";
import { FilterPill, type FilterPillOption } from "@/components/ui/filter-pill";
import { StatusPill } from "@/components/ui/status-pill";
import { Truncated } from "@/components/ui/truncated";
import { useToast } from "@/components/ui/toast";
import { DOC_BOTTOM_BAR, DOC_FRAME, DocRemarksLine } from "@/components/purchase/doc-surface";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { fmtFixed, fmtMoney, fmtNumber } from "@/lib/format";
import { diaLabel } from "@/lib/stores/dia";
import { loadDyeingBudgetRate, loadProcessingCandidates, loadProcessingReIds, loadShadeMemory, saveProcessingDelivery } from "@/lib/process/processing-actions";
import type { DyeShadeOption } from "@/lib/masters/dye-shade-types";
import { ShadePicker } from "@/components/process/shade-picker";
import { loadDyeingConfirmedRates, loadProcessBudgetRate, loadProcessConfirmedRates } from "@/lib/process/rate-confirmation-actions";
import {
  SHADE_GROUPS,
  confirmedProcessRateFor,
  confirmedShadeRateFor,
  netOf,
  type ProcessConfirmedRate,
  type ShadeConfirmedRate,
  type ShadeGroup,
} from "@/lib/process/rate-confirmation-types";
import {
  compoundedLoss,
  type ProcessingCandidate,
  type ProcessingDraft,
  type ProcessingProcess,
  type ProcessingStock,
  type StageLabel,
} from "@/lib/process/processing-types";
import type { KnitOrderOption } from "@/lib/production/knitting-service";

type Vendors = { all: { id: string; name: string }[]; byMode: { category: string[]; shade: string[]; process: string[] } };
/** What the operator types on a candidate line. */
type LineState = {
  dispatch: string;
  colour: string;
  /** The line's Shade No (0874) — its group fills `shade`, which prices the line. */
  shade_id: string;
  shade: ShadeGroup | "";
  rate: string;
  /** The rate came from the Rate Confirmation and was not typed over since. */
  rate_auto: boolean;
  gsm: string;
  dia: string;
  /** The RE's approved budget rate; null = none, undefined = not read yet. */
  budget?: number | null;
  /** The shade group was filled from the colour's last dyeing line — not picked here (yet). */
  shade_remembered?: boolean;
};
const n = (v: string) => {
  const x = Number(v);
  return v.trim() === "" || !Number.isFinite(x) ? null : x;
};
const r3 = (x: number) => Math.round(x * 1000) / 1000;
/* Headings WRAP in full — never "Program …" (user 2026-11-17, screenshot 4247). */
const TH = "border border-[var(--table-head-border)] bg-[var(--table-head-bg)] px-2 py-1.5 text-left align-bottom text-xs font-semibold text-[var(--table-head-fg)] !whitespace-normal break-words ![text-overflow:clip] !overflow-visible";
const THR = `${TH} !text-right`;
const TD = "border border-border p-0 align-middle";
const CELL = "block px-2 py-1.5 text-sm";
const CELLR = `${CELL} text-right tabular-nums`;

/**
 * PROCESS ▸ PROCESSING ▸ PROCESSING DELIVERY (DC) — spec "Dyeing & Processing Delivery Module"
 * (user 2026-11-17; plan doc/process/processing-delivery-plan.md). The Knitting Order's layout for the
 * processes after it: header · the pill row (Order Type → Buyer → RE No, several REs) · a block per RE
 * whose lines are the fabrics its CURRENT Fabric BOM routes through the chosen process · Delivery Now.
 *
 *   PROCESS ONLY SHOW (§3) — "Available" counts only the RE's stock at a stage the process runs on
 *     (0864: Dyeing → Greige; Compacting → Dyed / Wash / Print …). Unstaged stock is counted too.
 *   SINGLE vs MULTIPLE (§4) — a chain lists its steps; one DC; the GRN receives at the last step.
 *   COLOUR PLANNING (§5) — a dyeing line takes its Target Colour from the plan and a Shade Group; the
 *     processor's Colour-wise rate fills Basic Rate (amber once typed over); Net = Basic × (1 + GST).
 *   STOCK ON HOLD (§6) — Dispatch above Available marks the line red with its shortfall, and Delivery
 *     Now stays shut; the server refuses it too.
 *   MD APPROVAL — a Net Rate above the RE's budget sends the delivery to the MD on Delivery Now (0863).
 */
export function ProcessingDeliveryEditor({
  orders,
  processes,
  stages,
  vendors,
  today,
  nextDcNo = null,
  draft = null,
  shades,
  canAddShade = false,
}: {
  /** The Shade master (0874) — every dyeing line names a Shade No. */
  shades: DyeShadeOption[];
  /** May add a shade from the line ("+ Add Shade" — masters:create). */
  canAddShade?: boolean;
  /** A saved draft reopened to change it (0869) — its values fill the editor; Save rewrites it in place. */
  draft?: ProcessingDraft | null;
  /** The DC No the next Job Work DC will take (0868) — shown in place of "(auto)". */
  nextDcNo?: string | null;
  orders: KnitOrderOption[];
  processes: ProcessingProcess[];
  stages: StageLabel[];
  vendors: Vendors;
  today: string;
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, start] = useTransition();
  const [, startLoad] = useTransition();

  const [processId, setProcessId] = useState(draft?.process_id ?? "");
  /** Sub Process (0874) — optional (user D2); "" = the plain process. */
  const [subId, setSubId] = useState(draft?.sub_category_id ?? "");
  /** The REs whose current Fabric BOM routes this process + sub-process; null = not read yet. */
  const [reAllowed, setReAllowed] = useState<Set<string> | null>(null);
  /** The Shade master as this screen holds it — a shade added from one line is offered on every line. */
  const [shadeList, setShadeList] = useState<DyeShadeOption[]>(shades);
  const [chainType, setChainType] = useState<"single" | "multiple">(draft?.chain_type ?? "single");
  const [chain, setChain] = useState<{ key: string; process_id: string; sub: string; loss: string }[]>(
    () => draft?.chain.map((c, i) => ({ key: `d${i}`, process_id: c.process_id, sub: c.sub_category_id ?? "", loss: c.loss_pct ? String(c.loss_pct) : "" })) ?? [],
  );
  const [vendorId, setVendorId] = useState(draft?.vendor_id ?? "");
  const [reIds, setReIds] = useState<string[]>(draft?.re_ids ?? []);
  const [buyers, setBuyers] = useState<string[]>([]);
  const [kind, setKind] = useState<string[]>([]);
  const [dcDate, setDcDate] = useState(draft?.dc_date ?? today);
  const [expected, setExpected] = useState(draft?.expected_return_date ?? "");
  const [vehicle, setVehicle] = useState("");
  const [gstPct, setGstPct] = useState(draft?.gst_rate_pct != null ? String(draft.gst_rate_pct) : "5");
  const [allowedLoss, setAllowedLoss] = useState(draft?.allowed_loss_pct != null ? String(draft.allowed_loss_pct) : "");
  const [notes, setNotes] = useState(draft?.notes ?? "");
  /** A reopened draft counts as unsaved only once the operator changes something (AGENTS.md reload guard). */
  const [touched, setTouched] = useState(false);
  const [candidates, setCandidates] = useState<ProcessingCandidate[]>([]);
  const [stock, setStock] = useState<ProcessingStock[]>([]);
  const [loadNotes, setLoadNotes] = useState<string[]>([]);
  const [lines, setLines] = useState<Record<string, LineState>>({});
  const [shadeRates, setShadeRates] = useState<ShadeConfirmedRate[]>([]);
  const [procRates, setProcRates] = useState<ProcessConfirmedRate[]>([]);
  /** Colour (capitals) → the shade group last saved for it on a dyeing line. */
  const [shadeMemory, setShadeMemory] = useState<Record<string, ShadeGroup>>({});
  const keySeq = useRef(0);

  const proc = processes.find((p) => p.id === processId) ?? null;
  const subName = proc?.sub_categories.find((x) => x.id === subId)?.name ?? null;
  /** "DYEING [WITH BIOWASH]" — the way the Fabric BOM prints a route step. */
  const procLabel = proc ? (subName ? `${proc.name} [${subName}]` : proc.name) : "";
  const dyeing = proc?.kind === "dyeing";
  const stageName = useMemo(() => new Map(stages.map((s) => [s.id, s.label])), [stages]);
  const typedAny = Object.values(lines).some((l) => (n(l.dispatch) ?? 0) > 0);
  useUnsavedGuard((draft ? touched : typedAny) || isPending);

  // ---------- rates: the processor's confirmed card for this kind of process ----------
  function loadRates(vendor: string, p: ProcessingProcess | null, list: ProcessingCandidate[] = candidates) {
    if (!vendor || !p) {
      setShadeRates([]);
      setProcRates([]);
      return;
    }
    startLoad(async () => {
      if (p.kind === "dyeing") {
        const r = await loadDyeingConfirmedRates(vendor);
        setShadeRates(r);
        setProcRates([]);
        refillRates(r, [], p, list);
      } else {
        const r = await loadProcessConfirmedRates(vendor);
        setProcRates(r);
        setShadeRates([]);
        refillRates([], r, p, list);
      }
    });
  }
  const confirmedFor = (c: ProcessingCandidate, l: LineState | undefined, sr = shadeRates, pr = procRates, p = proc) =>
    p?.kind === "dyeing" ? confirmedShadeRateFor(sr, (l?.shade || null) as ShadeGroup | null, c.re_id) : confirmedProcessRateFor(pr, p?.id ?? null, c.re_id);
  /** Every line whose rate is still the card's (or blank) takes the card's rate. */
  function refillRates(sr: ShadeConfirmedRate[], pr: ProcessConfirmedRate[], p: ProcessingProcess, list: ProcessingCandidate[]) {
    setLines((ls) => {
      const next = { ...ls };
      for (const c of list) {
        const l = next[c.key];
        if (!l || (!l.rate_auto && (n(l.rate) ?? 0) > 0)) continue;
        const r = confirmedFor(c, l, sr, pr, p);
        next[c.key] = r ? { ...l, rate: String(r.basic_rate), rate_auto: true } : l.rate_auto ? { ...l, rate: "", rate_auto: false } : l;
      }
      return next;
    });
  }

  // ---------- candidates: what the picked REs need processed, and the stock they may draw ----------
  function loadCandidates(nextRes: string[], p: ProcessingProcess | null, seed: ProcessingDraft["lines"] | null = null, sub: string = subId) {
    if (!p || !nextRes.length) {
      setCandidates([]);
      setStock([]);
      setLines({});
      setLoadNotes([]);
      return;
    }
    startLoad(async () => {
      const [res, memory] = await Promise.all([
        loadProcessingCandidates(nextRes, p.id, draft?.id ?? null, sub || null),
        p.kind === "dyeing" ? loadShadeMemory() : Promise.resolve({} as Record<string, ShadeGroup>),
      ]);
      if (!res.ok) return toastError(res.error);
      setShadeMemory(memory);
      setCandidates(res.candidates);
      setStock(res.stock);
      // A REOPENED DRAFT'S LINES land on the candidate they were saved from: same RE · fabric and the
      // plan's colour, else the first of that RE · fabric not yet taken. One the plan no longer has is said.
      const fromDraft = new Map<string, LineState>();
      if (seed) {
        const used = new Set<number>();
        const take = (c: ProcessingCandidate) => {
          const plan = (c.colour ?? "").trim().toUpperCase();
          let i = seed.findIndex((l, j) => !used.has(j) && l.re_id === c.re_id && l.item_id === c.item_id && (l.color_name ?? "").toUpperCase() === plan);
          if (i < 0) i = seed.findIndex((l, j) => !used.has(j) && l.re_id === c.re_id && l.item_id === c.item_id);
          if (i < 0) return;
          used.add(i);
          const l = seed[i];
          fromDraft.set(c.key, {
            dispatch: l.dispatch_kg ? String(l.dispatch_kg) : "",
            colour: l.color_name ?? c.colour ?? "",
            shade_id: l.shade_id ?? "",
            shade: (l.shade_group ?? "") as ShadeGroup | "",
            rate: l.rate ? String(l.rate) : "",
            rate_auto: false,
            gsm: l.target_gsm != null ? String(l.target_gsm) : "",
            dia: l.target_dia ?? c.dia ?? "",
          });
        };
        res.candidates.forEach(take);
        const lost = seed.length - used.size;
        if (lost > 0) res.notes.push(`${lost} saved line${lost === 1 ? " is" : "s are"} no longer in the RE's Fabric BOM for this process — saving drops ${lost === 1 ? "it" : "them"}.`);
      }
      setLoadNotes(res.notes);
      setLines((prev) => {
        const next: Record<string, LineState> = {};
        for (const c of res.candidates) {
          const saved = fromDraft.get(c.key);
          if (saved) {
            next[c.key] = saved;
            continue;
          }
          // A colour dyed before starts with the shade group it was dyed in last time.
          const remembered = c.colour ? memory[c.colour.trim().toUpperCase()] : undefined;
          next[c.key] = prev[c.key] ?? {
            dispatch: "",
            colour: c.colour ?? "",
            shade_id: "",
            shade: remembered ?? "",
            shade_remembered: !!remembered,
            rate: "",
            rate_auto: false,
            gsm: "",
            dia: c.dia ?? "",
          };
        }
        return next;
      });
      // Budgets, line by line.
      for (const c of res.candidates) readBudget(c, c.colour ?? "", p);
      // The fresh list, not the closure's (it still holds the previous REs' lines).
      if (vendorId) loadRates(vendorId, p, res.candidates);
    });
  }
  function readBudget(c: ProcessingCandidate, colour: string, p: ProcessingProcess) {
    startLoad(async () => {
      const b = p.kind === "dyeing" ? await loadDyeingBudgetRate(c.re_id, colour, c.item_id) : await loadProcessBudgetRate(c.re_id, p.id, c.item_id);
      setLines((ls) => (ls[c.key] ? { ...ls, [c.key]: { ...ls[c.key], budget: b } } : ls));
    });
  }

  /** RE No narrows to the REs whose current Fabric BOM routes this process + sub-process (0874). */
  function loadReAllowed(pid: string, sub: string) {
    if (!pid) return setReAllowed(null);
    startLoad(async () => {
      const res = await loadProcessingReIds(pid, sub || null);
      if (!res.ok) return toastError(res.error);
      setReAllowed(new Set(res.ids));
    });
  }
  /** `sub` arrives with the process when the operator picks "DYEING · WITH BIOWASH" from the one list. */
  function changeProcess(id: string, sub = "") {
    const p = processes.find((x) => x.id === id) ?? null;
    setProcessId(id);
    setSubId(sub);
    setChain((ch) =>
      chainType === "multiple" && ch.length === 0 && id
        ? [{ key: `c${keySeq.current++}`, process_id: id, sub, loss: "" }]
        : // Step 1 of a chain is the primary process — it carries the same sub-process.
          ch.map((x, i) => (i === 0 && x.process_id === id ? { ...x, sub } : x)),
    );
    loadReAllowed(id, sub);
    loadCandidates(reIds, p, null, sub);
  }
  function changeVendor(id: string) {
    setVendorId(id);
    loadRates(id, proc);
  }
  function pickOrders(next: string[]) {
    setReIds(next);
    loadCandidates(next, proc);
  }
  function setLine(key: string, patch: Partial<LineState>) {
    setLines((ls) => ({ ...ls, [key]: { ...ls[key], ...patch } }));
  }
  /** A Shade No fills its group from the Shade master, and through it the confirmed rate (0874, D1). */
  function pickShadeNo(c: ProcessingCandidate, x: DyeShadeOption | null) {
    setLine(c.key, { shade_id: x?.id ?? "" });
    if (x) {
      pickShade(c, x.shade_group);
      setLine(c.key, { shade_remembered: false });
    }
  }
  function pickShade(c: ProcessingCandidate, shade: ShadeGroup | "") {
    const l = lines[c.key];
    const r = confirmedShadeRateFor(shadeRates, (shade || null) as ShadeGroup | null, c.re_id);
    const typedOver = !l.rate_auto && (n(l.rate) ?? 0) > 0;
    setLine(c.key, typedOver ? { shade } : r ? { shade, rate: String(r.basic_rate), rate_auto: true } : { shade, rate: l.rate_auto ? "" : l.rate, rate_auto: false });
  }

  // A REOPENED DRAFT loads its REs' lines and the processor's rates once, on open.
  const opened = useRef(false);
  useEffect(() => {
    if (!draft || opened.current) return;
    opened.current = true;
    const p = processes.find((x) => x.id === draft.process_id) ?? null;
    loadReAllowed(draft.process_id, draft.sub_category_id ?? "");
    loadCandidates(draft.re_ids, p, draft.lines, draft.sub_category_id ?? "");
    // loadCandidates is redefined each render; the draft is read once, on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- the pill row (Order Type → Buyer → RE No) ----------
  const passes = (o: KnitOrderOption) => (!buyers.length || buyers.includes(o.buyer_id ?? "__none__")) && (!kind.length || kind.includes("re"));
  const buyerOptions: FilterPillOption[] = [...new Map(orders.map((o) => [o.buyer_id ?? "__none__", o.buyer_name ?? "No buyer"])).entries()].map(([value, label]) => ({
    value,
    label,
    count: orders.filter((o) => (o.buyer_id ?? "__none__") === value).length,
  }));
  // ROUTED REs ONLY (0874): with a process picked, an RE is offered only when its current Fabric BOM
  // routes fabric through that process + sub-process. One already picked that falls out stays, said.
  const routed = (o: KnitOrderOption) => !reAllowed || reAllowed.has(o.id);
  const orderOptions: FilterPillOption[] = orders
    .filter((o) => (passes(o) && routed(o)) || reIds.includes(o.id))
    .map((o) => ({
      value: o.id,
      label: o.order_number ?? "(no RE No)",
      sublabel: routed(o) ? (o.buyer_name ?? undefined) : `Not routed through ${procLabel || "this process"}`,
    }));

  // ---------- the figures each line answers ----------
  const availOf = (c: ProcessingCandidate) => r3(stock.filter((b) => b.re_id === c.re_id && b.item_id === c.item_id).reduce((t, b) => t + b.qty, 0));
  /** Stock is per RE · fabric; two colours of one fabric share it, so the shortfall is cumulative in line order. */
  const shortOf = useMemo(() => {
    const out = new Map<string, number>();
    const used = new Map<string, number>();
    for (const c of candidates) {
      const want = n(lines[c.key]?.dispatch ?? "") ?? 0;
      if (want <= 0) continue;
      const k = `${c.re_id}#${c.item_id}`;
      const have = r3(stock.filter((b) => b.re_id === c.re_id && b.item_id === c.item_id).reduce((t, b) => t + b.qty, 0)) - (used.get(k) ?? 0);
      used.set(k, (used.get(k) ?? 0) + want);
      if (want > have + 0.0005) out.set(c.key, r3(want - Math.max(0, have)));
    }
    return out;
  }, [candidates, lines, stock]);
  const availableNote = proc
    ? `Stock at ${proc.input_stage_ids.map((id) => stageName.get(id) ?? "?").join(" / ") || "any stage"} (and unstaged stock) for ${proc.name}. ` +
      (proc.output_stage_id ? `It comes back ${stageName.get(proc.output_stage_id) ?? ""}.` : "It comes back at the stage it was sent.")
    : undefined;
  const stagesOf = (c: ProcessingCandidate) => {
    const mine = stock.filter((b) => b.re_id === c.re_id && b.item_id === c.item_id);
    const set = new Set(mine.map((b) => (b.stage_id ? (stageName.get(b.stage_id) ?? "?") : "Unstaged")));
    // 0890: the kg by fabric dia, when the stock is dia-tracked — "Fin 74 · Knit 30: 120".
    const byDia = new Map<string, number>();
    for (const b of mine) {
      const d = diaLabel(b);
      if (d) byDia.set(d, r3((byDia.get(d) ?? 0) + b.qty));
    }
    return [[...set].join(" · "), ...[...byDia].map(([d, kg]) => `${d}: ${fmtNumber(kg)}`)].filter(Boolean).join("\n");
  };
  const gst = n(gstPct) ?? 0;
  const live = candidates.filter((c) => (n(lines[c.key]?.dispatch ?? "") ?? 0) > 0);
  const problems: string[] = [];
  if (!processId) problems.push("Pick the process");
  if (!vendorId) problems.push("Pick the processor");
  if (!reIds.length) problems.push("Pick the RE No");
  if (!live.length && reIds.length && processId) problems.push("Enter a Dispatch Weight");
  if (shortOf.size) problems.push(`Stock On Hold on ${shortOf.size} line${shortOf.size === 1 ? "" : "s"}`);
  if (dyeing && live.some((c) => !lines[c.key].colour.trim() || !lines[c.key].shade_id || !lines[c.key].shade)) problems.push("A dyeing line needs its Target Colour, Shade No and Shade Group");
  if (chainType === "multiple" && chain.filter((c) => c.process_id).length < 2) problems.push("A chain needs at least two steps");
  const overBudget = live.filter((c) => {
    const l = lines[c.key];
    return l.budget != null && netOf(n(l.rate) ?? 0, gst) > l.budget + 1e-5;
  });
  const chainLoss = compoundedLoss(chain.map((c) => n(c.loss) ?? 0));

  function payload() {
    return {
      draft_id: draft?.id ?? null,
      vendor_id: vendorId,
      process_id: processId,
      sub_category_id: subId || null,
      chain_type: chainType,
      chain: chain.filter((c) => c.process_id).map((c) => ({ process_id: c.process_id, sub_category_id: c.sub || null, loss_pct: n(c.loss) ?? 0 })),
      dc_date: dcDate || today,
      expected_return_date: expected || null,
      vehicle_no: vehicle.trim() || null,
      gst_rate_pct: gst,
      allowed_loss_pct: n(allowedLoss),
      notes: notes.trim() || null,
      lines: live.map((c) => {
        const l = lines[c.key];
        return {
          re_id: c.re_id,
          item_id: c.item_id,
          description: `${c.fabric_name}${l.colour.trim() ? ` — ${l.colour.trim()}` : ""}`,
          program_kg: c.program_kg || null,
          dispatch_kg: n(l.dispatch) ?? 0,
          rate: n(l.rate) ?? 0,
          color_name: l.colour.trim() || null,
          shade_group: (l.shade || null) as ShadeGroup | null,
          shade_id: l.shade_id || null,
          target_gsm: n(l.gsm),
          target_dia: l.dia.trim() || null,
        };
      }),
    };
  }
  function submit(deliverNow: boolean) {
    if (problems.length) return;
    start(async () => {
      const res = await saveProcessingDelivery(payload(), deliverNow);
      if (!res.ok) return toastError(res.error);
      if (res.sentToMd) success(`${res.code ?? "Delivery"} saved — a Net Rate is above the RE budget, sent to the MD. Deliver once approved.`);
      else if (res.dcError) toastError(res.dcError);
      else success(deliverNow ? `${res.code ?? "Delivery"} dispatched — the Job Work DC is out` : `${res.code ?? "Delivery"} saved as draft`);
      setLines({});
      router.push(`/process/processing-delivery/${res.id}`);
    });
  }

  const vendorList = (() => {
    const ids = new Set(proc ? (proc.kind === "dyeing" ? vendors.byMode.shade : vendors.byMode.process) : []);
    return ids.size ? vendors.all.filter((v) => ids.has(v.id)) : vendors.all;
  })();
  const byRe = reIds.map((re) => ({ re, label: orders.find((o) => o.id === re)?.order_number ?? "RE", rows: candidates.filter((c) => c.re_id === re) }));

  return (
    <div className={`${DOC_FRAME} flex min-h-full flex-col`} data-focus-scope onChangeCapture={() => setTouched(true)}>
      <div className="space-y-4 p-4">
        {/* HEADER (spec §7.1) — ONE ROW (user 2026-11-17): each field the narrowest step that holds its
            value. DC No shows the number the next DC takes (0868), not "(auto)"; it is the next one NOW,
            so a DC saved elsewhere first takes it and this one the next. */}
        <FieldRow>
          <Field label="DC No" w="range">
            <Input readOnly value={nextDcNo ?? "(auto)"} title="The next DC No — given when the DC goes out" />
          </Field>
          <Field label="DC Date" required w="code" htmlFor="pd-date">
            <Input id="pd-date" type="date" required value={dcDate} onChange={(e) => setDcDate(e.target.value)} />
          </Field>
          <Field label="Process" required w="term" htmlFor="pd-process">
            {/* A saved delivery keeps its process — the server refuses a change (0869). */}
            {/* SUB-PROCESSES ARE IN THIS ONE LIST (user 2026-11-20, screenshot 4272: "dyeing with bio wash
                added as sub process, it's not listing anywhere"). The master's DYEING ▸ WITH BIOWASH used to
                appear only in a second "Sub Process" box drawn AFTER DYEING was picked, so an operator
                scanning the Process list never found it. Each sub-process is now its own entry,
                "DYEING · WITH BIOWASH", carrying `process|sub` and set by one pick; plain "DYEING" is
                still the process with no sub-process (0874's D2). It still narrows the RE No list and the
                lines to the BOM route steps naming it. */}
            <Select
              id="pd-process"
              required
              disabled={!!draft}
              value={subId ? `${processId}|${subId}` : processId}
              onChange={(e) => {
                const [pid, sid = ""] = e.target.value.split("|");
                changeProcess(pid, sid);
              }}
            >
              <option value=""></option>
              {processes
                .filter((p) => !p.inactive || p.id === processId)
                .flatMap((p) => [
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>,
                  ...p.sub_categories.map((x) => (
                    <option key={`${p.id}|${x.id}`} value={`${p.id}|${x.id}`}>
                      {`${p.name} · ${x.name}`}
                    </option>
                  )),
                ])}
            </Select>
          </Field>
          <Field label="Process Chain" w="term" htmlFor="pd-chain">
            <Select
              id="pd-chain"
              value={chainType}
              onChange={(e) => {
                const v = e.target.value as "single" | "multiple";
                setChainType(v);
                if (v === "multiple" && !chain.length) {
                  setChain([
                    { key: `c${keySeq.current++}`, process_id: processId, sub: subId, loss: "" },
                    { key: `c${keySeq.current++}`, process_id: "", sub: "", loss: "" },
                  ]);
                }
              }}
            >
              <option value="single">Single Process</option>
              <option value="multiple">Multiple Process</option>
            </Select>
          </Field>
          <Field label="GST %" w="num" htmlFor="pd-gst">
            <Input id="pd-gst" type="number" min="0" max="28" step="any" value={gstPct} onChange={(e) => setGstPct(e.target.value)} />
          </Field>
          <Field label="Expected Return" w="code" htmlFor="pd-exp">
            <Input id="pd-exp" type="date" min={dcDate} value={expected} onChange={(e) => setExpected(e.target.value)} />
          </Field>
          <Field label="Vehicle No" w="range" htmlFor="pd-veh">
            <Input id="pd-veh" value={vehicle} onChange={(e) => setVehicle(e.target.value)} />
          </Field>
          <Field label="Allowed Loss %" w="hug" htmlFor="pd-loss" hint={chainType === "multiple" && chainLoss > 0 && !allowedLoss.trim() ? `Chain: ${fmtNumber(chainLoss)}%` : undefined}>
            <Input id="pd-loss" type="number" min="0" max="99" step="any" value={allowedLoss} onChange={(e) => setAllowedLoss(e.target.value)} />
          </Field>
        </FieldRow>

        {/* MULTIPLE PROCESS (spec §4.2) — the steps in order; the loss compounds. */}
        {chainType === "multiple" ? (
          <div className="rounded-lg border border-border bg-muted/30 p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Process steps — one DC, received once after the last step</p>
            <div className="flex flex-wrap items-end gap-2">
              {chain.map((c, i) => (
                <Fragment key={c.key}>
                  {i > 0 ? <span className="pb-2 text-muted-foreground">→</span> : null}
                  <div className="flex items-end gap-1">
                    <Field label={`Step ${i + 1}`} w="party">
                      <Select aria-label={`Step ${i + 1}`} value={c.process_id} onChange={(e) => setChain((ch) => ch.map((x) => (x.key === c.key ? { ...x, process_id: e.target.value, sub: "" } : x)))}>
                        <option value=""></option>
                        {processes
                          .filter((p) => !p.inactive || p.id === c.process_id)
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                      </Select>
                    </Field>
                    {(() => {
                      const sp = processes.find((p) => p.id === c.process_id);
                      return sp && sp.sub_categories.length ? (
                        <Field label="Sub Process" w="code">
                          <Select aria-label={`Step ${i + 1} sub process`} value={c.sub} onChange={(e) => setChain((ch) => ch.map((x) => (x.key === c.key ? { ...x, sub: e.target.value } : x)))}>
                            <option value="">—</option>
                            {sp.sub_categories.map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.name}
                              </option>
                            ))}
                          </Select>
                        </Field>
                      ) : null;
                    })()}
                    <Field label="Loss %" w="num">
                      <Input type="number" min="0" max="99" step="any" aria-label={`Step ${i + 1} loss %`} value={c.loss} onChange={(e) => setChain((ch) => ch.map((x) => (x.key === c.key ? { ...x, loss: e.target.value } : x)))} />
                    </Field>
                    {chain.length > 2 ? (
                      <button type="button" aria-label={`Remove step ${i + 1}`} data-row-remove className="mb-2 rounded p-1 text-muted-foreground hover:text-danger" onClick={() => setChain((ch) => ch.filter((x) => x.key !== c.key))}>
                        <X className="h-4 w-4" aria-hidden />
                      </button>
                    ) : null}
                  </div>
                </Fragment>
              ))}
              <Button type="button" variant="outline" data-row-add onClick={() => setChain((ch) => [...ch, { key: `c${keySeq.current++}`, process_id: "", sub: "", loss: "" }])}>
                <Plus className="h-4 w-4" aria-hidden /> Add step
              </Button>
            </div>
          </div>
        ) : null}

        {/* THE PILL ROW — Order Type → Buyer → RE No (several) · Processor. */}
        <div className="flex flex-wrap items-center gap-x-1 gap-y-2 rounded-xl border border-[#dde4eb] bg-[#fafbfc] px-3 py-2.5">
          <FilterPill id="pd-kind" label="Order Type" family="order" icon={LayoutGrid} multiple options={[{ value: "re", label: "RE", count: orders.length }]} value={kind} onChange={setKind} />
          <FilterPill id="pd-buyer" label="Buyer" family="order" icon={User} wide multiple options={buyerOptions} value={buyers} emptyText="No open order" onChange={setBuyers} />
          <FilterPill
            id="pd-re"
            label="Orders"
            family="order"
            icon={FileText}
            required
            wide
            multiple
            placeholder="Choose the RE No"
            options={orderOptions}
            value={reIds}
            emptyText="No open order is left by the pills before it"
            onChange={pickOrders}
          />
          <span aria-hidden className="mx-0.5 hidden h-5 w-px shrink-0 bg-[#dde4eb] sm:block" />
          <FilterPill
            id="pd-vendor"
            label="Processor"
            family="vendor"
            icon={Store}
            required
            wide
            placeholder="Choose the processor"
            options={vendorList.map((v) => ({ value: v.id, label: v.name }))}
            value={vendorId}
            emptyText="No approved vendor"
            onChange={changeVendor}
          />
        </div>
        {loadNotes.map((t, i) => (
          <p key={i} className="text-xs text-warning">
            {t}
          </p>
        ))}

        {/* ONE BLOCK PER RE — its fabrics the Fabric BOM routes through this process. */}
        {byRe.map(({ re, label, rows }) => (
          <section key={re} className="rounded-lg border border-border">
            <div className="flex items-center gap-3 border-b border-border bg-muted/30 px-3 py-2">
              <span className="font-mono text-sm font-semibold text-primary">{label}</span>
              <span className="text-xs text-muted-foreground">{rows.length ? `${rows.length} line${rows.length === 1 ? "" : "s"} to ${procLabel.toLowerCase() || "process"}` : proc ? `The Fabric BOM routes no fabric of this RE through ${procLabel}` : "Pick the process"}</span>
            </div>
            {rows.length ? (
              <div className="overflow-x-auto" data-grid-style="sheet" data-grid-cells="flat">
                {/* FIT, NOT FOLD, NO SCROLL (user 2026-11-17, screenshots 4245 / 4246: "like knitting, without
                    scrolling"). The Knitting Order's rule: a fixed table whose columns take SHARES of the pane,
                    so the row always fits it — rem widths scrolled, since this app's root font is above 16px.
                    Category rides under the fabric; Net and Budget share a cell; Status says On Hold with
                    its shortfall beneath. Shares sum to 100 % with and without the two dyeing columns (dyeing:
                    14 + 11 + 10 + 9 + 7 × 4 + 8 + 6 + 8 + 8; Shade No added 0874). */}
                <table className="w-full table-fixed border-collapse">
                  <colgroup>
                    <col style={{ width: dyeing ? "14%" : "24%" }} />
                    {dyeing ? <col style={{ width: "11%" }} /> : null}
                    {dyeing ? <col style={{ width: "10%" }} /> : null}
                    {dyeing ? <col style={{ width: "9%" }} /> : null}
                    <col style={{ width: dyeing ? "7%" : "9%" }} />
                    <col style={{ width: dyeing ? "7%" : "9%" }} />
                    <col style={{ width: dyeing ? "7%" : "9%" }} />
                    <col style={{ width: dyeing ? "7%" : "9%" }} />
                    <col style={{ width: dyeing ? "8%" : "10%" }} />
                    <col style={{ width: dyeing ? "6%" : "8%" }} />
                    <col style={{ width: dyeing ? "8%" : "10%" }} />
                    <col style={{ width: dyeing ? "8%" : "12%" }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th className={TH}>Fabric · Category</th>
                      {dyeing ? <th className={TH}>Target Colour</th> : null}
                      {dyeing ? <th className={TH}>Shade No</th> : null}
                      {dyeing ? <th className={TH}>Shade Group</th> : null}
                      <th className={THR}>Program kg</th>
                      {/* PROCESS ONLY SHOW, SAID ON HOVER (user 2026-11-17: the sentence above the grid could hide)
                          — which stages "Available" counts, and what the process gives back. */}
                      <th className={THR} title={availableNote}>
                        Available kg
                      </th>
                      <th className={THR}>Dispatch kg</th>
                      <th className={THR}>Basic ₹/kg</th>
                      <th className={THR}>Net · Budget</th>
                      <th className={THR}>GSM</th>
                      <th className={TH}>Dia / Width</th>
                      <th className={TH}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((c) => {
                      const l = lines[c.key];
                      if (!l) return null;
                      const conf = confirmedFor(c, l);
                      const overridden = !!conf && l.rate.trim() !== "" && Math.abs((n(l.rate) ?? 0) - conf.basic_rate) > 1e-6;
                      const net = netOf(n(l.rate) ?? 0, gst);
                      const over = l.budget != null && net > l.budget + 1e-5;
                      const want = n(l.dispatch) ?? 0;
                      const short = shortOf.get(c.key);
                      return (
                        <tr key={c.key} data-grid-row>
                          <td className={TD}>
                            {/* FABRIC · CATEGORY IS THE ONE CELL THAT CUTS (user 2026-11-17: "this field only we can
                                give as …, a single row") — one line each, the whole name on hover (Truncated).
                                Every other cell and heading wraps in full (screenshot 4247). */}
                            <Truncated className="block px-2 pt-1.5 text-sm font-medium" text={c.fabric_name} />
                            <Truncated
                              className="block px-2 pb-1.5 text-xs text-muted-foreground"
                              text={[c.category_name, c.placed_kg > 0 ? `${fmtNumber(c.placed_kg)} kg on other deliveries` : null].filter(Boolean).join(" · ") || "—"}
                            />
                          </td>
                          {dyeing ? (
                            <td className={TD}>
                              <Input
                                aria-label="Target colour"
                                value={l.colour}
                                onChange={(e) => setLine(c.key, { colour: e.target.value })}
                                onBlur={() => {
                                  if (proc) readBudget(c, l.colour, proc);
                                  // A typed colour dyed before takes its remembered shade — only into an empty pick.
                                  const remembered = shadeMemory[l.colour.trim().toUpperCase()];
                                  if (remembered && !l.shade) {
                                    pickShade(c, remembered);
                                    setLine(c.key, { shade_remembered: true });
                                  }
                                }}
                              />
                            </td>
                          ) : null}
                          {dyeing ? (
                            <td className={TD}>
                              <ShadePicker
                                shades={shadeList}
                                value={l.shade_id}
                                colour={l.colour}
                                canCreate={canAddShade}
                                invalid={want > 0 && !l.shade_id}
                                onChange={(x) => pickShadeNo(c, x)}
                                onCreated={(x) => setShadeList((ls) => [...ls, x])}
                              />
                            </td>
                          ) : null}
                          {dyeing ? (
                            <td className={TD}>
                              <Select
                                compact
                                aria-label="Shade group"
                                value={l.shade}
                                title={l.shade_remembered ? "Remembered from this colour's last dyeing — change it if this lot differs" : undefined}
                                className={l.shade_remembered ? "italic" : undefined}
                                onChange={(e) => {
                                  pickShade(c, e.target.value as ShadeGroup | "");
                                  setLine(c.key, { shade_remembered: false });
                                }}
                              >
                                <option value=""></option>
                                {SHADE_GROUPS.map((g) => (
                                  <option key={g.value} value={g.value}>
                                    {g.label}
                                  </option>
                                ))}
                              </Select>
                            </td>
                          ) : null}
                          <td className={TD}>
                            <span className={CELLR}>{fmtNumber(c.program_kg)}</span>
                          </td>
                          <td className={TD} title={stagesOf(c) || undefined}>
                            <span className={`${CELLR} ${availOf(c) > 0 ? "" : "text-danger"}`}>{fmtNumber(availOf(c))}</span>
                          </td>
                          <td className={`${TD} ${short ? "bg-danger/10" : ""}`}>
                            <Input type="number" min="0" step="any" aria-label="Dispatch weight (kg)" className="text-right" value={l.dispatch} onChange={(e) => setLine(c.key, { dispatch: e.target.value })} />
                          </td>
                          <td className={TD} title={conf ? `Confirmed ₹${fmtFixed(conf.basic_rate, 2)}/kg (${conf.code ?? "rate card"})` : "No confirmed rate"}>
                            <Input
                              type="number"
                              min="0"
                              step="any"
                              aria-label="Basic rate per kg"
                              className={`text-right ${overridden ? "font-semibold text-warning" : ""}`}
                              value={l.rate}
                              onChange={(e) => setLine(c.key, { rate: e.target.value, rate_auto: false })}
                            />
                          </td>
                          <td className={`${TD} ${over ? "bg-danger/10" : ""}`}>
                            <span className={`block px-2 pt-1.5 text-right text-sm font-semibold tabular-nums ${over ? "text-danger" : ""}`}>{l.rate ? fmtMoney(net) : "—"}</span>
                            <span className="block px-2 pb-1.5 text-right text-xs tabular-nums text-muted-foreground">
                              {l.budget === undefined ? "budget …" : l.budget === null ? "no budget" : `budget ${fmtMoney(l.budget)}`}
                            </span>
                          </td>
                          <td className={TD}>
                            <Input type="number" min="0" step="any" aria-label="Target GSM" className="text-right" value={l.gsm} onChange={(e) => setLine(c.key, { gsm: e.target.value })} />
                          </td>
                          <td className={TD}>
                            <Input aria-label="Target dia / width" value={l.dia} onChange={(e) => setLine(c.key, { dia: e.target.value })} />
                          </td>
                          <td className={`${TD} px-2`}>
                            {want <= 0 ? (
                              <span className="text-xs text-muted-foreground">—</span>
                            ) : short ? (
                              <span className="flex flex-col items-start gap-0.5 py-1">
                                <StatusPill tone="danger">On Hold</StatusPill>
                                <span className="text-xs text-danger">short {fmtNumber(short)} kg</span>
                              </span>
                            ) : (
                              <StatusPill tone="success">Available</StatusPill>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        ))}

        <DocRemarksLine maxWidthClass="max-w-none" value={notes} onChange={setNotes} />
      </div>

      <div className={`${DOC_BOTTOM_BAR} mt-auto`} data-focus-region="footer" style={{ paddingRight: "5rem" }}>
        {overBudget.length && !problems.length ? (
          <span className="text-sm text-danger">
            {overBudget.length} line{overBudget.length === 1 ? "" : "s"} above the RE budget — Delivery Now sends it to the MD
          </span>
        ) : null}
        {problems.length ? <span className="text-sm font-medium text-danger">{problems.join(" · ")}</span> : null}
        <div className="ml-auto flex items-center gap-2">
          <Button type="button" variant="outline" disabled={isPending} onClick={() => router.push(draft ? `/process/processing-delivery/${draft.id}` : "/process/processing-delivery")}>
            Cancel
          </Button>
          <Button type="button" variant="outline" disabled={isPending || !!problems.length} onClick={() => submit(false)}>
            {draft ? "Save Changes" : "Save Draft"}
          </Button>
          <Button type="button" disabled={isPending || !!problems.length} onClick={() => submit(true)}>
            {isPending ? "Working…" : "Delivery Now"}
          </Button>
        </div>
      </div>
    </div>
  );
}
