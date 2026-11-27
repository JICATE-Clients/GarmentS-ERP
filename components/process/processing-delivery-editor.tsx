"use client";

import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Circle, FileText, Layers, PackageCheck, Palette, Route, Store, User, Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { BudgetReasonField } from "@/components/process/budget-reason-field";
import { budgetReasonText, OTHER_REASON } from "@/lib/process/budget-reasons";
import { Segmented } from "@/components/ui/segmented";
import { Field, FieldRow } from "@/components/ui/field";
import { FilterPill, type FilterPillOption } from "@/components/ui/filter-pill";
import { Truncated } from "@/components/ui/truncated";
import { useToast } from "@/components/ui/toast";
import { DOC_BOTTOM_BAR, DOC_FRAME, DocRemarksLine } from "@/components/purchase/doc-surface";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { fmtFixed, fmtMoney, fmtNumber } from "@/lib/format";
import { diaLabel } from "@/lib/stores/dia";
import { loadAllProcessingCandidates, loadBudgetHint, loadDyeingBudgetRate, loadShadeMemory, saveProcessingDelivery } from "@/lib/process/processing-actions";
import { loadDyeingConfirmedRates, loadProcessBudgetRate, loadProcessConfirmedRates } from "@/lib/process/rate-confirmation-actions";
import {
  confirmedProcessRateFor,
  confirmedShadeRateFor,
  netOf,
  SHADE_GROUPS,
  type ProcessConfirmedRate,
  type ShadeConfirmedRate,
  type ShadeGroup,
} from "@/lib/process/rate-confirmation-types";
import {
  type ProcessingCandidate,
  type ProcessingDraft,
  type ProcessingProcess,
  type ProcessingStock,
  type StageLabel,
} from "@/lib/process/processing-types";
import type { KnitOrderOption } from "@/lib/production/knitting-service";

type Vendors = { all: { id: string; name: string }[]; byMode: { category: string[]; shade: string[]; process: string[] } };
/** One process step of a line's route (0927). */
type Step = { key: string; process_id: string; sub: string; loss: string };
/** What the operator types on a candidate line. */
type LineState = {
  dispatch: string;
  /** Circular knit: rolls sent with the kg (0925). */
  rolls: string;
  /** EACH LINE ITS OWN STEPS (0927): this line's process steps in order; absent = the primary process
   *  alone. Its step rates live in `steps`, keyed by the step's `key`. */
  route?: Step[];
  /** FLAT KNIT (0926): pieces + kg per size, keyed by size_id; `dispatch` is kept = Σ kg. */
  sizes?: Record<string, { pcs: string; kg: string }>;
  /** Flat knit whose BOM names no sizes: the pieces typed for the whole line. */
  pieces?: string;
  colour: string;
  /** The line's Shade No — TYPED, not a master pick (user 2026-11-20: "Shade No … manual entry, not master"). */
  shade_no: string;
  shade: ShadeGroup | "";
  rate: string;
  /** The rate came from the Rate Confirmation and was not typed over since. */
  rate_auto: boolean;
  gsm: string;
  dia: string;
  /** The shade group was filled from the colour's last dyeing line — not picked here (yet). */
  shade_remembered?: boolean;
  /** MULTIPLE PROCESS (0921, D1): a Basic Rate per chain step, keyed by the step's `key`. A step with
   *  no entry — or an `auto` one — reads its own process's rate card; typing over it stores it here. */
  steps?: Record<string, { rate: string; auto: boolean }>;
};
/** One row of a chain line's step-rate grid (Step · Basic · GST % · Net). */
const n = (v: string) => {
  const x = Number(v);
  return v.trim() === "" || !Number.isFinite(x) ? null : x;
};
const r3 = (x: number) => Math.round(x * 1000) / 1000;
/* Headings WRAP in full — never "Program …" (user 2026-11-17, screenshot 4247). */
const TH = "border border-[var(--table-head-border)] bg-[var(--table-head-bg)] px-2 py-1.5 text-left align-bottom text-xs font-semibold text-[var(--table-head-fg)] !whitespace-normal break-words ![text-overflow:clip] !overflow-visible";
const THR = `${TH} !text-right`;
const TD = "border border-border p-0 align-middle";
const CELL = "block px-2 py-1 text-sm";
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
}: {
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

  const [vendorId, setVendorId] = useState(draft?.vendor_id ?? "");
  const [reIds, setReIds] = useState<string[]>(draft?.re_ids ?? []);
  const [buyers, setBuyers] = useState<string[]>([]);
  const [dcDate, setDcDate] = useState(draft?.dc_date ?? today);
  // Defaults to TODAY (client spec 2026-11-21: "expected date defaults to today"); a draft keeps its own.
  const [expected, setExpected] = useState(draft ? (draft.expected_return_date ?? "") : today);
  const [vehicle, setVehicle] = useState("");
  const [transporter, setTransporter] = useState("");
  const [lrNo, setLrNo] = useState("");
  const [driverPhone, setDriverPhone] = useState("");
  /** PROCESS TYPE (user 2026-11-20, screenshot 4285: "single or multi … in the details, near Allowed Loss %"):
   *  Single = each line takes ONE process; Multiple = each line may take several steps, in order. */
  /** + MULTI-VENDOR (client spec "Mode 3", 2026-11-20): each vendor has its own DC — this one carries only the
   *  steps THIS processor does (its confirmed rate card), the rest go on the next vendor's DC after the GRN. */
  const [processMode, setProcessMode] = useState<"single" | "multiple" | "vendor">(draft?.chain_type ?? "single");
  /** Group = ORDER group (user 2026-11-20): Garment Order · Sample · IWO. Only garment REs are routed today. */
  const [group, setGroup] = useState<string[]>([]);  /** The problems line shows only after the first Save / Delivery Now (client 2026-11-20: "error fires
   *  before the operator finishes"). Until then the buttons stay live, so the click is what reveals it. */
  const [tried, setTried] = useState(false);
  /** PROCESS + COLOUR FILTERS (client spec 2026-11-21): `process|sub` - only the fabrics that go through
   *  it, each starting on it; and, for a dyeing process only, one planned colour. "" = every one. */
  const [processFilter, setProcessFilter] = useState("");
  const [colourFilter, setColourFilter] = useState("");
  /** MORE THAN BUDGET — why (0932, client 2026-11-21): asked only while a line is above its budget or has none. */
  const [reasonPick, setReasonPick] = useState("");
  const [reasonNote, setReasonNote] = useState("");
  const [gstPct, setGstPct] = useState(draft?.gst_rate_pct != null ? String(draft.gst_rate_pct) : "5");
  const [allowedLoss, setAllowedLoss] = useState(draft?.allowed_loss_pct != null ? String(draft.allowed_loss_pct) : "");
  const [notes, setNotes] = useState(draft?.notes ?? "");
  /** A reopened draft counts as unsaved only once the operator changes something (AGENTS.md reload guard). */
  const [touched, setTouched] = useState(false);
  const [candidates, setCandidates] = useState<ProcessingCandidate[]>([]);
  const [stock, setStock] = useState<ProcessingStock[]>([]);
  const [loadNotes, setLoadNotes] = useState<string[]>([]);
  /** Per RE: fabrics whose route is knitting only — left out, said in the RE header (2026-11-25). */
  const [knitOnly, setKnitOnly] = useState<Record<string, number>>({});
  const [lines, setLines] = useState<Record<string, LineState>>({});
  const [shadeRates, setShadeRates] = useState<ShadeConfirmedRate[]>([]);
  const [procRates, setProcRates] = useState<ProcessConfirmedRate[]>([]);
  /** Colour (capitals) → the shade group last saved for it on a dyeing line. */
  const [shadeMemory, setShadeMemory] = useState<Record<string, ShadeGroup>>({});
  const keySeq = useRef(0);
  /** BUDGET PER STEP (plan "one rule each"): approved rate, else the Draft / Rejected one (0928), keyed
   *  RE | fabric | process | sub | colour-for-dyeing. A line's budget is the SUM over its steps. */
  const [budgetCache, setBudgetCache] = useState<Record<string, { approved: number | null; hint: { rate: number; status: string; code: string | null } | null; failed?: boolean }>>({});
  const budgetAsked = useRef(new Set<string>());

  const stageName = useMemo(() => new Map(stages.map((s) => [s.id, s.label])), [stages]);
  const typedAny = Object.values(lines).some((l) => (n(l.dispatch) ?? 0) > 0);
  useUnsavedGuard((draft ? touched : typedAny) || isPending);

  // ---------- rates: the processor's confirmed cards, both kinds (a line may dye AND compact) ----------
  function loadRates(vendor: string) {
    if (!vendor) {
      setShadeRates([]);
      setProcRates([]);
      return;
    }
    startLoad(async () => {
      const [sr, pr] = await Promise.all([loadDyeingConfirmedRates(vendor), loadProcessConfirmedRates(vendor)]);
      setShadeRates(sr);
      setProcRates(pr);
    });
  }

  // ---------- candidates: every fabric the picked REs' Fabric BOMs route, with its route ----------
  /* PROCESS IS A COLUMN OF THE LINES (user 2026-11-20, screenshot 4284). There is no header process to
     narrow by: every fabric of the RE that its BOM sends through any process is a line, and the line's
     Process cell starts from that fabric's BOM route. */
  function loadCandidates(nextRes: string[], seed: ProcessingDraft["lines"] | null = null) {
    if (!nextRes.length) {
      setCandidates([]);
      setStock([]);
      setLines({});
      setLoadNotes([]);
      setKnitOnly({});
      return;
    }
    startLoad(async () => {
      const [res, memory] = await Promise.all([loadAllProcessingCandidates(nextRes, draft?.id ?? null), loadShadeMemory()]);
      if (!res.ok) return toastError(res.error);
      setShadeMemory(memory);
      setKnitOnly(res.knitOnly);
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
          // Its steps: the saved step rows (0927), else the delivery's one process at the saved rate.
          const steps = l.step_rates?.length
            ? [...l.step_rates].sort((a, b) => a.sno - b.sno)
            : draft
              ? [{ sno: 1, process_id: draft.process_id, sub_category_id: draft.sub_category_id, basic_rate: l.rate, rate_auto: false, loss_pct: 0 }]
              : [];
          fromDraft.set(c.key, {
            dispatch: l.dispatch_kg ? String(l.dispatch_kg) : "",
            rolls: l.rolls != null ? String(l.rolls) : "",
            pieces: l.pieces != null && !l.sizes?.length ? String(l.pieces) : "",
            sizes: l.sizes?.length ? Object.fromEntries(l.sizes.map((z) => [z.size_id, { pcs: String(z.pieces), kg: String(z.net_kg) }])) : undefined,
            colour: l.color_name ?? c.colour ?? "",
            shade_no: l.shade_no ?? "",
            shade: (l.shade_group ?? "") as ShadeGroup | "",
            rate: "",
            rate_auto: false,
            gsm: l.target_gsm != null ? String(l.target_gsm) : "",
            dia: l.target_dia ?? c.dia ?? "",
            route: steps.length ? steps.map((x) => ({ key: `r${x.sno}`, process_id: x.process_id, sub: x.sub_category_id ?? "", loss: x.loss_pct ? String(x.loss_pct) : "" })) : undefined,
            steps: steps.length ? Object.fromEntries(steps.map((x) => [`r${x.sno}`, { rate: String(x.basic_rate), auto: x.rate_auto }])) : undefined,
          });
        };
        res.candidates.forEach(take);
        const lost = seed.length - used.size;
        if (lost > 0) res.notes.push(`${lost} saved line${lost === 1 ? " is" : "s are"} no longer in the RE's Fabric BOM — saving drops ${lost === 1 ? "it" : "them"}.`);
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
            rolls: "",
            colour: c.colour ?? "",
            shade_no: "",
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
    });
  }
  function changeVendor(id: string) {
    setVendorId(id);
    loadRates(id);
  }
  function pickOrders(next: string[]) {
    setReIds(next);
    loadCandidates(next);
  }
  function setLine(key: string, patch: Partial<LineState>) {
    setLines((ls) => ({ ...ls, [key]: { ...ls[key], ...patch } }));
  }
  /** A Shade Group reprices the line's DYEING step from the shade card — `stepCard` reads it. */
  function pickShade(c: ProcessingCandidate, shade: ShadeGroup | "") {
    setLine(c.key, { shade });
  }

  // A REOPENED DRAFT loads its REs' lines and the processor's rates once, on open.
  const opened = useRef(false);
  useEffect(() => {
    if (!draft || opened.current) return;
    opened.current = true;
    loadCandidates(draft.re_ids, draft.lines);
    const vendor = draft.vendor_id;
    if (vendor)
      startLoad(async () => {
        const [sr, pr] = await Promise.all([loadDyeingConfirmedRates(vendor), loadProcessConfirmedRates(vendor)]);
        setShadeRates(sr);
        setProcRates(pr);
      });
    // loadCandidates is redefined each render; the draft is read once, on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- the pill row (Order Type → Buyer → RE No) ----------
  const passes = (o: KnitOrderOption) => !buyers.length || buyers.includes(o.buyer_id ?? "__none__");
  const buyerOptions: FilterPillOption[] = [...new Map(orders.map((o) => [o.buyer_id ?? "__none__", o.buyer_name ?? "No buyer"])).entries()].map(([value, label]) => ({
    value,
    label,
    count: orders.filter((o) => (o.buyer_id ?? "__none__") === value).length,
  }));
  // An RE is offered when it has an approved Fabric BOM — nothing to route without one.
  const routed = (o: KnitOrderOption) => o.has_bom;
  /* THE PROCESSOR NARROWS THE ORDERS (user 2026-11-20, U3): an RE is offered when the processor holds an
     in-force confirmed rate — a card line for the RE itself, or a general one (no RE = every order) — on
     ANY of its cards. A processor with no card at all narrows nothing (said in a note): the rate is then
     typed, and refusing every RE would read as "nothing to send". Picking the processor never clears Buyer. */
  const vendorReScope: { all: boolean; ids: Set<string> } | null = (() => {
    if (!vendorId) return null;
    const cards = [...shadeRates.map((r) => r.sales_order_id), ...procRates.map((r) => r.sales_order_id)];
    if (!cards.length) return null;
    if (cards.some((r) => !r)) return { all: true, ids: new Set() };
    return { all: false, ids: new Set(cards as string[]) };
  })();
  const vendorHasNoCard = !!vendorId && vendorReScope === null;
  const ratedBy = (o: KnitOrderOption) => !vendorReScope || vendorReScope.all || vendorReScope.ids.has(o.id);
  /* ORDER / GROUP TYPE — ONE PILL (client 2026-11-21, screenshot 4295: "Group and Order Type share
     identical categories"). The Order Type pill only ever offered "RE", which IS the Garment Order group,
     so the two said one thing twice. Worded with both names, as on the Fabric Receipt (GRN). Only Garment
     Order REs are routed for processing today; Sample and IWO stay listed with the reason (U2), never as
     an empty pick that reads as "nothing to send". */
  const inGroup = () => !group.length || group.includes("garment");
  const groupOptions: FilterPillOption[] = [
    { value: "garment", label: "Bulk · RE", sublabel: "Garment Order", count: orders.length },
    { value: "sample", label: "Sample · SIW", sublabel: "Not routed for processing yet", count: 0 },
    { value: "iwo", label: "General · IWO", sublabel: "Not routed for processing yet", count: 0 },
  ];
  const orderOptions: FilterPillOption[] = orders
    .filter((o) => (inGroup() && passes(o) && routed(o) && ratedBy(o)) || reIds.includes(o.id))
    .map((o) => ({
      value: o.id,
      label: o.order_number ?? "(no RE No)",
      // The RE No alone (2026-11-20): the Buyer pill beside it already says whose it is.
      sublabel: !routed(o) ? "No approved Fabric BOM" : !ratedBy(o) ? "No rate from this processor" : undefined,
    }));

  const gst = n(gstPct) ?? 0;
  /* ---------- EACH LINE ITS PROCESS(ES) (0927 + user 2026-11-20: Process is a column of the lines) ----------
     A line's route is what its Process cell holds: picked steps, else its Fabric BOM route narrowed to the
     steps this processor has a confirmed rate for, else the BOM's first step. Every step reads ITS OWN
     card — a dyeing step the shade card at the line's Shade Group, any other its process card — exact on
     the sub-process (0915); typed over = amber; the line's Basic is the sum of its steps. */
  const vendorPrices = (pid: string, sub: string | null) =>
    processes.find((p) => p.id === pid)?.kind === "dyeing"
      ? shadeRates.some((r) => (r.sub_category_id ?? null) === sub)
      : procRates.some((r) => r.process_id === pid && (r.sub_category_id ?? null) === sub);
  /** Does the picked processor hold ANY confirmed card? Without one, Multi-vendor cannot narrow anything. */
  const vendorHasCards = shadeRates.length + procRates.length > 0;
  const routeOf = (c: ProcessingCandidate | undefined, l: LineState | undefined): Step[] => {
    if (l?.route) return l.route.filter((s) => s.process_id).slice(0, processMode === "single" ? 1 : undefined);
    let bom = (c?.bom_route ?? []).map((x, i) => ({ key: `b${i}`, process_id: x.process_id, sub: x.sub_category_id ?? "", loss: "" }));
    // A PICKED PROCESS (the filter) is where an untouched line starts: its BOM route from that step on.
    if (processFilter) {
      const at = bom.findIndex((x) => `${x.process_id}|${x.sub}` === processFilter);
      if (at >= 0) bom = bom.slice(at);
    }
    const priced = bom.filter((x) => vendorPrices(x.process_id, x.sub || null));
    if (processMode === "single") return (processFilter ? bom : priced.length ? priced : bom).slice(0, 1);
    // MULTI-VENDOR: only this processor's steps — none of them on this fabric = nothing for this DC.
    if (processMode === "vendor") return vendorHasCards ? priced : [];
    return priced.length ? priced : bom.slice(0, 1);
  };
  // ---------- the figures each line answers ----------
  /* STOCK AT THE LINE'S STAGE (client spec Mode 3, 2026-11-20: "processed stock … available for DC-02"). A
     line counts only the RE's stock at a stage its FIRST step takes as input (plus unstaged stock) — so after
     GRN-01 brings dyed fabric back, a Compacting line sees the dyed kg and a Dyeing line does not. */
  const lineStock = (c: ProcessingCandidate) => {
    const first = routeOf(c, lines[c.key])[0];
    const takes = new Set(first ? (processes.find((p) => p.id === first.process_id)?.input_stage_ids ?? []) : []);
    return stock.filter((b) => b.re_id === c.re_id && b.item_id === c.item_id && (!takes.size || b.stage_id == null || takes.has(b.stage_id)));
  };
  const availOf = (c: ProcessingCandidate) => r3(lineStock(c).reduce((t, b) => t + b.qty, 0));
  /** Stock is per RE · fabric · stage; two colours of one fabric share it, so the shortfall is cumulative in line order. */
  const shortOf = (() => {
    const out = new Map<string, number>();
    const used = new Map<string, number>();
    for (const c of candidates) {
      const want = n(lines[c.key]?.dispatch ?? "") ?? 0;
      if (want <= 0) continue;
      const k = `${c.re_id}#${c.item_id}#${routeOf(c, lines[c.key])[0]?.process_id ?? ""}`;
      const have = availOf(c) - (used.get(k) ?? 0);
      used.set(k, (used.get(k) ?? 0) + want);
      if (want > have + 0.0005) out.set(c.key, r3(want - Math.max(0, have)));
    }
    return out;
  })();
  const availableNote = "Stock at a stage the line's first process takes (and unstaged stock).";
  const stagesOf = (c: ProcessingCandidate) => {
    const mine = lineStock(c);
    const set = new Set(mine.map((b) => (b.stage_id ? (stageName.get(b.stage_id) ?? "?") : "Unstaged")));
    // 0890: the kg by fabric dia, when the stock is dia-tracked — "Fin 74 · Knit 30: 120".
    const byDia = new Map<string, number>();
    for (const b of mine) {
      const d = diaLabel(b);
      if (d) byDia.set(d, r3((byDia.get(d) ?? 0) + b.qty));
    }
    return [[...set].join(" · "), ...[...byDia].map(([d, kg]) => `${d}: ${fmtNumber(kg)}`)].filter(Boolean).join("\n");
  };
  const isDye = (pid: string) => processes.find((p) => p.id === pid)?.kind === "dyeing";
  const lineDyes = (c: ProcessingCandidate, l: LineState | undefined) => routeOf(c, l).some((s) => isDye(s.process_id));
  /** "DYEING [WITH BIOWASH]" — a step as the Fabric BOM prints it. */
  /** A step the Process master list does not hold (a BOM step whose process is not `for_fabric`) is
      named from the BOM itself — never a raw id, never "?" (client 2026-11-21, screenshot 4294). */
  const bomStepName = new Map(candidates.flatMap((c) => (c.bom_route ?? []).filter((s) => s.name).map((s) => [`${s.process_id}|${s.sub_category_id ?? ""}`, s.name!] as const)));
  const stepName = (pid: string, sub: string) => {
    const p = processes.find((x) => x.id === pid);
    const sn = p?.sub_categories.find((x) => x.id === sub)?.name;
    return p ? (sn ? `${p.name} [${sn}]` : p.name) : (bomStepName.get(`${pid}|${sub}`) ?? bomStepName.get(`${pid}|`) ?? "Process not in the list");
  };
  /** Available, said with its stage — and where the rest of the RE's fabric is, when it is elsewhere (fix 5). */
  const availText = (c: ProcessingCandidate) => {
    const first = routeOf(c, lines[c.key])[0];
    const p = first ? processes.find((x) => x.id === first.process_id) : undefined;
    const at = p?.input_stage_ids.map((id) => stageName.get(id) ?? "?").join(" / ") || "any stage";
    const mine = new Set(lineStock(c));
    const others = new Map<string, number>();
    for (const b of stock) {
      if (b.re_id !== c.re_id || b.item_id !== c.item_id || mine.has(b)) continue;
      const k = b.stage_id ? (stageName.get(b.stage_id) ?? "?") : "Unstaged";
      others.set(k, r3((others.get(k) ?? 0) + b.qty));
    }
    // Nothing at the input stage is said plainly (client spec: "⚠ 0 kg Available (No stock at input stage)").
    const head = availOf(c) > 0 ? `${fmtNumber(availOf(c))} at ${at}` : `⚠ 0 kg available — no stock at ${at} (input stage)`;
    return [head, ...[...others].map(([k, q]) => `${fmtNumber(q)} at ${k}`)].join(" · ");
  };
  /** The stage(s) the line's first step takes — the short line under the Available figure (2026-11-25). */
  const inputStageOf = (c: ProcessingCandidate) => {
    const first = routeOf(c, lines[c.key])[0];
    const p = first ? processes.find((x) => x.id === first.process_id) : undefined;
    return p?.input_stage_ids.map((id) => stageName.get(id) ?? "?").join(" / ") || "any stage";
  };
  const budgetKey = (c: ProcessingCandidate, s: Step, l: LineState | undefined) =>
    `${c.re_id}|${c.item_id}|${s.process_id}|${s.sub}|${isDye(s.process_id) ? (l?.colour ?? "").trim().toUpperCase() : ""}`;
  /** A line's budget = Σ its steps' budget rates; all approved → approved; else, if every step has at least a
   *  draft, the draft sum (still to the MD); else none. */
  const budgetOf = (c: ProcessingCandidate, l: LineState | undefined) => {
    const steps = routeOf(c, l);
    const facts = steps.map((s) => budgetCache[budgetKey(c, s, l)]);
    if (!steps.length) return { state: "none" as const, approved: null, hint: null };
    if (facts.some((f) => !f)) return { state: "loading" as const, approved: null, hint: null };
    const fs = facts as NonNullable<(typeof facts)[number]>[];
    if (fs.some((f) => f.failed)) return { state: "failed" as const, approved: null, hint: null };
    if (fs.every((f) => f.approved != null)) return { state: "ok" as const, approved: r3(fs.reduce((t, f) => t + (f.approved ?? 0), 0)), hint: null };
    if (fs.every((f) => f.approved != null || f.hint)) {
      return {
        state: "hint" as const,
        approved: null,
        hint: { rate: r3(fs.reduce((t, f) => t + (f.approved ?? f.hint?.rate ?? 0), 0)), status: fs.some((f) => f.hint?.status === "rejected") ? "rejected" : "draft", code: fs.find((f) => f.hint)?.hint?.code ?? null },
      };
    }
    return { state: "none" as const, approved: null, hint: null };
  };
  /* The budget facts not read yet — one key per RE · fabric · step (· colour), joined so the effect below
     re-runs only when the SET of needed keys changes (a step picked, a colour typed, an RE added). */
  const budgetNeed = [...new Set(candidates.flatMap((c) => routeOf(c, lines[c.key]).map((s) => budgetKey(c, s, lines[c.key]))))].filter((k) => !(k in budgetCache)).join("\n");
  useEffect(() => {
    const keys = budgetNeed ? budgetNeed.split("\n").filter((k) => !budgetAsked.current.has(k)) : [];
    if (!keys.length) return;
    for (const k of keys) budgetAsked.current.add(k);
    /* EACH STEP ANSWERS ON ITS OWN (user 2026-11-20: "budget …" never cleared). The reads used to run as one
       Promise.all inside a transition: one failed server call dropped every answer, and the keys were never
       asked again — so the line waited forever. Now each key settles by itself; a failure is recorded (the
       cell says "budget ?") and logged, and the key is released so the next change asks again. */
    for (const k of keys) {
      const [re, item, pid, sub, colour] = k.split("|");
      const p = processes.find((x) => x.id === pid);
      void (async () => {
        try {
          const approved = p?.kind === "dyeing" ? await loadDyeingBudgetRate(re, colour, item, sub || null) : await loadProcessBudgetRate(re, pid, item, sub || null);
          const hint = approved == null ? await loadBudgetHint(re, pid, item, sub || null, colour || null) : null;
          setBudgetCache((prev) => ({ ...prev, [k]: { approved, hint } }));
        } catch (err) {
          console.warn("[processing-delivery] budget read failed", k, err);
          budgetAsked.current.delete(k);
          setBudgetCache((prev) => ({ ...prev, [k]: { approved: null, hint: null, failed: true } }));
        }
      })();
    }
    // `processes` is a prop that does not change; the effect is keyed on the needed keys alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [budgetNeed]);
  const stepCard = (c: ProcessingCandidate, l: LineState | undefined, s: Step) =>
    processes.find((p) => p.id === s.process_id)?.kind === "dyeing"
      ? confirmedShadeRateFor(shadeRates, (l?.shade || null) as ShadeGroup | null, c.re_id, s.sub || null)
      : confirmedProcessRateFor(procRates, s.process_id, c.re_id, s.sub || null);
  /* A step's Basic Rate is the processor's confirmed card for that step (a dyeing step: the line's Shade
     Group card) until typed on the step's row; typed over = amber. */
  const stepRatesOf = (c: ProcessingCandidate, l: LineState | undefined) =>
    routeOf(c, l).map((s, i) => {
      const card = stepCard(c, l, s)?.basic_rate ?? null;
      const own = l?.steps?.[s.key];
      const typed = !!own && !own.auto;
      // An auto step with no card keeps what the draft saved, rather than reading blank.
      const rate = typed ? own.rate : card != null ? String(card) : (own?.rate ?? "");
      return { key: s.key, sno: i + 1, process_id: s.process_id, sub: s.sub, loss: s.loss, card, typed, rate };
    });
  /** The line's Basic ₹/kg: the sum of its steps (one step = that step's rate). */
  const rateOf = (c: ProcessingCandidate, l: LineState | undefined) => r3(stepRatesOf(c, l).reduce((t, s) => t + (n(s.rate) ?? 0), 0));
  function setStepRate(lineKey: string, stepKey: string, v: string) {
    setLines((ls) => {
      const l = ls[lineKey];
      if (!l) return ls;
      const steps = { ...(l.steps ?? {}) };
      // Clearing the box hands the step back to its card.
      if (v.trim() === "") delete steps[stepKey];
      else steps[stepKey] = { rate: v, auto: false };
      return { ...ls, [lineKey]: { ...l, steps } };
    });
  }
  /* FLAT KNIT (redesign phase 3, 0926): a collar or cuff goes out in pieces AND kg, size by size, on rows
     open beneath its line — no popup. Typing a size's kg keeps the line's Dispatch kg = Σ sizes. */
  function setSize(c: ProcessingCandidate, sizeId: string, patch: Partial<{ pcs: string; kg: string }>) {
    setLines((ls) => {
      const l = ls[c.key];
      if (!l) return ls;
      const sizes = { ...(l.sizes ?? {}) };
      sizes[sizeId] = { ...(sizes[sizeId] ?? { pcs: "", kg: "" }), ...patch };
      const kg = r3(Object.values(sizes).reduce((t, z) => t + (n(z.kg) ?? 0), 0));
      return { ...ls, [c.key]: { ...l, sizes, dispatch: kg > 0 ? String(kg) : "" } };
    });
  }
  function flatPayload(c: ProcessingCandidate, l: LineState) {
    const sizes = (c.flat_sizes ?? [])
      .map((z) => ({ size_id: z.size_id, pieces: Math.round(n(l.sizes?.[z.size_id]?.pcs ?? "") ?? 0), net_kg: r3(n(l.sizes?.[z.size_id]?.kg ?? "") ?? 0) }))
      .filter((z) => z.pieces > 0 || z.net_kg > 0);
    const pieces = sizes.length ? sizes.reduce((t, z) => t + z.pieces, 0) : Math.round(n(l.pieces ?? "") ?? 0);
    return { sizes, pieces: pieces > 0 ? pieces : null };
  }
  /** The Process Steps dropdown: every process, and each sub-process as its own entry ("DYEING [WITH BIOWASH]"). */
  const allStepOptions = processes
    .filter((p) => !p.inactive || Object.values(lines).some((l) => l.route?.some((c) => c.process_id === p.id)))
    .flatMap((p) => [{ id: `${p.id}|`, label: p.name }, ...p.sub_categories.map((x) => ({ id: `${p.id}|${x.id}`, label: `${p.name} [${x.name}]` }))]);
  const offered =
    processMode === "vendor" && vendorHasCards
      ? allStepOptions.filter((o) => {
          const [pid, sid = ""] = o.id.split("|");
          return vendorPrices(pid, sid || null);
        })
      : allStepOptions;
  /* THE STEP A LINE HOLDS ALWAYS SURVIVES (Disabled rows rule): a BOM step outside the list above —
     a process not marked for fabric, a retired one, one this vendor does not price — is still offered
     by name, so the cell reads "COMPACTING" instead of printing its uuid (screenshot 4294). */
  const offeredIds = new Set(offered.map((o) => o.id));
  const heldSteps = [
    ...new Map(
      candidates
        .flatMap((c) => routeOf(c, lines[c.key]))
        .map((s) => `${s.process_id}|${s.sub}`)
        .filter((id) => !offeredIds.has(id))
        .map((id) => {
          const [pid, sid = ""] = id.split("|");
          return [id, { id, label: stepName(pid, sid) }] as const;
        }),
    ).values(),
  ];
  const stepOptions = heldSteps.length ? [...offered, ...heldSteps] : offered;
  /** A line's Process Steps cell: picked in order = its steps in order; a step kept keeps its loss % and rate. */
  function pickSteps(lineKey: string, next: string[]) {
    const l = lines[lineKey];
    if (!l) return;
    const c = candidates.find((x) => x.key === lineKey);
    const prev = routeOf(c, l);
    const route = next.map((v) => {
      const [pid, sid = ""] = v.split("|");
      return prev.find((x) => x.process_id === pid && x.sub === sid) ?? { key: `s${keySeq.current++}`, process_id: pid, sub: sid, loss: "" };
    });
    setLine(lineKey, { route });
  }
  function changeMode(m: "single" | "multiple" | "vendor") {
    setProcessMode(m);
    /* THE PROCESS PILL IS SINGLE-PROCESS ONLY (client 2026-11-25, screenshot 4331): Multi-Process and
       Multi-Vendor pick their steps per line in the table, so the pill is hidden there — and a hidden
       filter must not keep narrowing `inView`, or lines vanish with nothing on screen to say why. */
    if (m !== "single") {
      setProcessFilter("");
      setColourFilter("");
    }
    if (m === "single") setLines((ls) => Object.fromEntries(Object.entries(ls).map(([k, l]) => [k, l.route ? { ...l, route: l.route.slice(0, 1) } : l])));
    // Multi-vendor starts every line again from the processor's own steps.
    if (m === "vendor") setLines((ls) => Object.fromEntries(Object.entries(ls).map(([k, l]) => [k, { ...l, route: undefined }])));
  }
  /** A line the Process / Colour filters hide is not sent - what is on screen is what goes. */
  /* MULTI-VENDOR FOLD (2026-11-25): a line with none of this processor's steps is not on this DC — it
     leaves the grid (named once under its RE) and is never sent, rather than a row of dead inputs. */
  const notThisVendors = (c: ProcessingCandidate) => processMode === "vendor" && vendorHasCards && routeOf(c, lines[c.key]).length === 0;
  const inView = (c: ProcessingCandidate) =>
    !notThisVendors(c) &&
    (!processFilter || (c.bom_route ?? []).some((x) => `${x.process_id}|${x.sub_category_id ?? ""}` === processFilter)) &&
    (!colourFilter || (c.colour ?? "").toUpperCase() === colourFilter);
  const live = candidates.filter((c) => inView(c) && (n(lines[c.key]?.dispatch ?? "") ?? 0) > 0);
  /* THE FOOTER TOTAL (client 2026-11-21, screenshot 4295: "Total Outward Weight: 396.27 kg (16 Rolls)") —
     what Delivery Now sends: the `live` lines only, kg + rolls (circular) + pieces (flat knit). */
  const outKg = r3(live.reduce((t, c) => t + (n(lines[c.key]?.dispatch ?? "") ?? 0), 0));
  const outRolls = live.reduce((t, c) => t + (c.is_flat_knit ? 0 : Math.trunc(n(lines[c.key]?.rolls ?? "") ?? 0)), 0);
  const outPcs = live.reduce((t, c) => t + (c.is_flat_knit ? (flatPayload(c, lines[c.key]).pieces ?? 0) : 0), 0);
  /* THE DELIVERY'S PROCESS IS DERIVED (no header field): the first line's first step; a Multiple Process
     delivery as soon as a line has two steps or two lines take different routes. The server re-derives it. */
  const routeKey = (c: ProcessingCandidate) => routeOf(c, lines[c.key]).map((s) => `${s.process_id}|${s.sub}`).join(">");
  const primary = live.length ? (routeOf(live[0], lines[live[0].key])[0] ?? null) : null;
  const isChain = live.some((c) => routeOf(c, lines[c.key]).length > 1) || new Set(live.map(routeKey)).size > 1;
  const anyDye = candidates.some((c) => lineDyes(c, lines[c.key]));
  const problems: string[] = [];
  if (!vendorId) problems.push("Pick the processor");
  if (!reIds.length) problems.push("Pick the RE No");
  if (!live.length && reIds.length) problems.push("Enter a Dispatch Weight");
  if (live.some((c) => !routeOf(c, lines[c.key]).length)) problems.push("Pick the process on every line you send");
  if (shortOf.size) problems.push(`Stock On Hold on ${shortOf.size} line${shortOf.size === 1 ? "" : "s"}`);
  // No Shade Group asked (user 2026-11-25): it is kept from the colour's last dyeing when known, never required.
  if (live.some((c) => lineDyes(c, lines[c.key]) && (!lines[c.key].colour.trim() || !lines[c.key].shade_no.trim())))
    problems.push("A dyeing line needs its Target Colour and Shade No");
  if (live.some((c) => c.is_flat_knit && !(flatPayload(c, lines[c.key]).pieces ?? 0))) problems.push("A flat-knit line needs its pieces");
  const overBudget = live.filter((c) => {
    const b = budgetOf(c, lines[c.key]);
    return b.approved != null && netOf(rateOf(c, lines[c.key]), gst) > b.approved + 1e-5;
  });
  /* NO BUDGET IS ALSO THE MD'S (client 2026-11-20, "Budget Net Rate & unbudgeted item rate"): a line
     whose RE carries no approved budget rate for this process still gets its Net Rate from the typed
     Basic + GST, and `process_rate_lines` (0863) already counts `budget_rate is null` as over budget —
     so Delivery Now sends it to the MD. Said on screen BEFORE the click, not only by the redirect. */
  const noBudget = live.filter((c) => {
    const b = budgetOf(c, lines[c.key]);
    return b.state === "hint" || b.state === "none" || b.state === "failed";
  });
  /* 0932: a delivery going to the MD for its rates says why (client 2026-11-21). It holds DELIVERY NOW
     only — Save Draft still saves, so an over-budget entry is never blocked from being kept. */
  const reasonMissing = (overBudget.length > 0 || noBudget.length > 0) && (!reasonPick || (reasonPick === OTHER_REASON && !reasonNote.trim()));

  function payload() {
    return {
      draft_id: draft?.id ?? null,
      vendor_id: vendorId,
      process_id: primary?.process_id ?? "",
      sub_category_id: primary?.sub || null,
      chain_type: (isChain ? "multiple" : "single") as "single" | "multiple",
      // 0927: the server derives the order's chain from the lines' own steps.
      chain: [],
      dc_date: dcDate || today,
      expected_return_date: expected || null,
      vehicle_no: vehicle.trim() || null,
      transporter: transporter.trim() || null,
      lr_no: lrNo.trim() || null,
      driver_phone: driverPhone.trim() || null,
      budget_reason: overBudget.length || noBudget.length ? budgetReasonText(reasonPick, reasonNote) || null : null,
      gst_rate_pct: gst,
      // ONE Loss % for the delivery in every mode (2026-11-21: steps carry a rate only, no loss of their own).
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
          rate: rateOf(c, l),
          // Always the line's steps — the server keeps them on a Multiple Process delivery and reads the
          // line's one process from them on a single one.
          step_rates: stepRatesOf(c, l).map((s) => ({ sno: s.sno, process_id: s.process_id, sub_category_id: s.sub || null, basic_rate: n(s.rate) ?? 0, rate_auto: !s.typed && s.card != null, loss_pct: 0 })),
          color_name: l.colour.trim() || null,
          shade_group: (l.shade || null) as ShadeGroup | null,
          shade_no: l.shade_no.trim().toUpperCase() || null,
          target_gsm: n(l.gsm),
          target_dia: l.dia.trim() || null,
          rolls: c.is_flat_knit ? null : l.rolls.trim() ? Math.max(0, Math.round(n(l.rolls) ?? 0)) : null,
          ...(c.is_flat_knit ? flatPayload(c, l) : {}),
        };
      }),
    };
  }
  function submit(deliverNow: boolean) {
    setTried(true);
    if (problems.length) return;
    if (deliverNow && reasonMissing) return toastError("Say why the rate is more than budget, then Delivery Now");
    start(async () => {
      const res = await saveProcessingDelivery(payload(), deliverNow);
      if (!res.ok) return toastError(res.error);
      if (res.sentToMd) success(`${res.code ?? "Delivery"} saved — more than budget, sent to the MD. Deliver once approved.`);
      else if (res.dcError) toastError(res.dcError);
      else success(deliverNow ? `${res.code ?? "Delivery"} dispatched — the Job Work DC is out` : `${res.code ?? "Delivery"} saved as draft`);
      setLines({});
      /* DELIVERY NOW → THE DC'S PRINT → BACK TO THE QUEUE (client 2026-11-21): the Job Work DC opens with
         its print dialog, and closing that returns to the Processing Delivery list — no Back, Back, Cancel
         out of a finished screen. Held for the MD: straight back to the list (nothing to print yet). */
      if (deliverNow && res.dcId) router.push(`/stores/process-dc/${res.dcId}/print?print=1`);
      else if (res.sentToMd) router.push("/process/processing-delivery");
      else router.push(`/process/processing-delivery/${res.id}`);
    });
  }

  // Approved processors of either kind — a line may dye or finish.
  const vendorList = (() => {
    const ids = new Set([...vendors.byMode.shade, ...vendors.byMode.process]);
    return ids.size ? vendors.all.filter((v) => ids.has(v.id)) : vendors.all;
  })();
  const byRe = reIds.map((re) => ({
    re,
    label: orders.find((o) => o.id === re)?.order_number ?? "RE",
    rows: candidates.filter((c) => c.re_id === re && inView(c)),
    /** Multi-vendor: this RE's lines with none of this processor's steps — named under the grid. */
    elsewhere: candidates.filter((c) => c.re_id === re && notThisVendors(c)),
  }));
  /* PROCESS FILTER OPTIONS - every step the picked REs' BOM routes carry, in route order. */
  const stepKeyOf = (x: { process_id: string; sub_category_id: string | null }) => `${x.process_id}|${x.sub_category_id ?? ""}`;
  const processOptions: FilterPillOption[] = [
    ...new Map(candidates.flatMap((c) => (c.bom_route ?? []).map((x) => [stepKeyOf(x), stepName(x.process_id, x.sub_category_id ?? "")] as const))).entries(),
  ].map(([value, label]) => ({ value, label, count: candidates.filter((c) => (c.bom_route ?? []).some((x) => stepKeyOf(x) === value)).length }));
  /* COLOUR FILTER - only for a DYEING process (any other is a finish stage, billed whatever the colour):
     the colours planned on the picked REs for it, each with the shade group it was last dyed in. */
  const filterIsDye = !!processFilter && isDye(processFilter.split("|")[0]);
  const colourOptions: FilterPillOption[] = filterIsDye
    ? [...new Set(candidates.filter((c) => (c.bom_route ?? []).some((x) => stepKeyOf(x) === processFilter)).map((c) => (c.colour ?? "").toUpperCase()).filter(Boolean))]
        .sort()
        .map((col) => {
          const g = shadeMemory[col];
          return { value: col, label: col, sublabel: g ? SHADE_GROUPS.find((x) => x.value === g)?.label : undefined };
        })
    : [];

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
          <Field label="GST %" w="num" htmlFor="pd-gst">
            <Input id="pd-gst" type="number" min="0" max="28" step="any" value={gstPct} onChange={(e) => setGstPct(e.target.value)} />
          </Field>
          <Field label="Expected Return" w="code" htmlFor="pd-exp">
            <Input id="pd-exp" type="date" min={dcDate} value={expected} onChange={(e) => setExpected(e.target.value)} />
          </Field>
          {/* LOSS % — ONE PLACE, EVERY MODE (client 2026-11-21, screenshot 4296: a step carries its rate only,
              no loss). It used to be per step on Multi-Process / Multi-Vendor, compounded here read-only. */}
          <Field label="Loss %" w="hug" htmlFor="pd-loss">
            <Input id="pd-loss" type="number" min="0" max="99" step="any" value={allowedLoss} onChange={(e) => setAllowedLoss(e.target.value)} />
          </Field>
        </FieldRow>

        {/* THE PILL ROW — Group → Order Type → Buyer → Processor → Order No (client 2026-11-20): each narrows
            the next, left to right. The Processor sits BEFORE the orders because it narrows them (U3). */}
        <div className="flex flex-wrap items-center gap-x-1 gap-y-2 rounded-xl border border-[#dde4eb] bg-[#fafbfc] px-3 py-2.5">
          <FilterPill id="pd-group" label="Order / Group Type" family="order" icon={Layers} multiple options={groupOptions} value={group} onChange={setGroup} />
          <FilterPill id="pd-buyer" label="Buyer" family="order" icon={User} wide multiple options={buyerOptions} value={buyers} emptyText="No open order" onChange={setBuyers} />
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
          <FilterPill
            id="pd-re"
            label="Order No"
            family="order"
            icon={FileText}
            required
            wide
            multiple
            placeholder="Choose the RE No"
            options={orderOptions}
            value={reIds}
            emptyText={vendorReScope && !vendorReScope.all ? "This processor has no confirmed rate for any open RE" : "No open order is left by the pills before it"}
            onChange={pickOrders}
          />
          {/* AFTER THE ORDER (client spec 2026-11-21): Process Type, then Process, then Colour. "Multiple"
              is named Multi-Process, so it reads apart from Single Process and Multi-Vendor. */}
          <span aria-hidden className="mx-0.5 hidden h-5 w-px shrink-0 bg-[#dde4eb] sm:block" />
          {/* PROCESS TYPE AS A PILL (user 2026-11-25): the caption inside the box like Processor* / Order No*,
              a soft lit word, an icon each, every label ending in "Process". */}
          <Segmented
            name="pd-mode"
            caption="Process Type"
            value={processMode}
            onChange={changeMode}
            options={[
              { value: "single", label: "Single Process", icon: Circle },
              { value: "multiple", label: "Multi Process", icon: Route },
              { value: "vendor", label: "Multi-Vendor Process", icon: Store },
            ]}
          />
          {processMode === "single" ? (
            <FilterPill
              id="pd-process"
              label="Process"
              family="item"
              icon={Workflow}
              wide
              placeholder="Every process"
              disabled={processOptions.length === 0}
              options={processOptions}
              value={processFilter}
              emptyText="Pick the RE No first"
              onChange={(v) => {
                setProcessFilter(v);
                // A finish stage has no colour to narrow by; a new dyeing process starts on every colour.
                setColourFilter("");
              }}
            />
          ) : null}
          {/* Colour narrows a dyeing process picked in the Process pill, so it is Single-only too (2026-11-25). */}
          {processMode === "single" ? (
            <FilterPill
              id="pd-colour"
              label="Colour"
              family="item"
              icon={Palette}
              wide
              placeholder={processFilter && !filterIsDye ? "N/A (finish stage)" : "Every colour"}
              disabled={!filterIsDye || colourOptions.length === 0}
              options={colourOptions}
              value={colourFilter}
              emptyText="No colour is planned for this process"
              onChange={setColourFilter}
            />
          ) : null}
        </div>
        {vendorHasNoCard ? (
          <p className="text-xs text-muted-foreground">
            {vendorList.find((v) => v.id === vendorId)?.name ?? "This processor"} has no confirmed rate — every RE is listed and the rates are typed.
          </p>
        ) : null}
        {loadNotes.map((t, i) => (
          <p key={i} className="text-xs text-warning">
            {t}
          </p>
        ))}

        {/* ONE BLOCK PER RE — every fabric its Fabric BOM routes through a process; each line picks its own.
            RE-CUT 2026-11-25 (plan "Multi-Process Line Table", screenshots 4332 · 104350 · 104522): ONE header
            row, every column naming its own unit (no group headings); one value per cell (Program and Available
            split); grey = worked out (`data-cell="calc"`), white = typed; no Shade Group column; the Process cell
            a Costing-style Process | Rate mini grid whose blank row shows only on the line being worked. */}
        {byRe.map(({ re, label, rows, elsewhere }) => {
          const reKg = r3(live.filter((c) => c.re_id === re).reduce((t, c) => t + (n(lines[c.key]?.dispatch ?? "") ?? 0), 0));
          const knitLeft = knitOnly[re] ?? 0;
          // Each set sums to 100 %. Process + Rate are two columns; the step rows inside split by the same ratio.
          /* Net is wide enough for "More than budget" on ONE line, GSM for its header (screenshot 4334: a
             7 % Net wrapped "No / budget" under a "—" and made every row three lines tall). */
          const W = anyDye
            ? { fab: 16, proc: 17, rate: 6, col: 8, shade: 7, prog: 6, avail: 7, disp: 6, rolls: 5, basic: 5, net: 9, gsm: 4, dia: 4 }
            : { fab: 18, proc: 18, rate: 7, col: 0, shade: 0, prog: 8, avail: 9, disp: 8, rolls: 6, basic: 6, net: 11, gsm: 4.5, dia: 4.5 };
          const split = `${(W.proc / (W.proc + W.rate)) * 100}% ${(W.rate / (W.proc + W.rate)) * 100}%`;
          const stepId = (s: { process_id: string; sub: string }) => `${s.process_id}|${s.sub}`;
          return (
            <section key={re} className="rounded-lg border border-border">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-muted/30 px-3 py-2">
                <span className="font-mono text-sm font-semibold text-primary">{label}</span>
                <span className="text-xs text-muted-foreground">
                  {rows.length
                    ? `${rows.length} line${rows.length === 1 ? "" : "s"}${reKg > 0 ? ` · ${fmtNumber(reKg)} kg to send` : ""}`
                    : elsewhere.length
                      ? "None of its lines are this processor's"
                      : "Its Fabric BOM routes no fabric through a process"}
                </span>
                {knitLeft ? (
                  <span className="ml-auto text-xs text-muted-foreground" title="Its Fabric BOM route here is Knitting only — that goes on a Knitting Order, not a processing DC">
                    {`${knitLeft} knitting-only line${knitLeft === 1 ? "" : "s"} left out`}
                  </span>
                ) : null}
              </div>
              {rows.length ? (
                <div className="overflow-x-auto" data-grid-style="sheet" data-grid-cells="flat">
                  <table className="w-full table-fixed border-collapse">
                    <colgroup>
                      <col style={{ width: `${W.fab}%` }} />
                      <col style={{ width: `${W.proc}%` }} />
                      <col style={{ width: `${W.rate}%` }} />
                      {anyDye ? <col style={{ width: `${W.col}%` }} /> : null}
                      {anyDye ? <col style={{ width: `${W.shade}%` }} /> : null}
                      <col style={{ width: `${W.prog}%` }} />
                      <col style={{ width: `${W.avail}%` }} />
                      <col style={{ width: `${W.disp}%` }} />
                      <col style={{ width: `${W.rolls}%` }} />
                      <col style={{ width: `${W.basic}%` }} />
                      <col style={{ width: `${W.net}%` }} />
                      <col style={{ width: `${W.gsm}%` }} />
                      <col style={{ width: `${W.dia}%` }} />
                    </colgroup>
                    <thead>
                      {/* ONE HEADER ROW (user 2026-11-25: "every field has its own header") — the group headings
                          Colour · Shade / Target (client 2026-11-20) are dropped; each column carries its unit. */}
                      <tr>
                        <th className={TH}>Fabric · Category</th>
                        <th className={TH}>Process</th>
                        <th className={THR}>Rate ₹/kg</th>
                        {anyDye ? <th className={TH}>Colour</th> : null}
                        {anyDye ? <th className={TH}>Shade No</th> : null}
                        <th className={THR}>Program kg</th>
                        {/* PROCESS ONLY SHOW, SAID ON HOVER — which stages "Available" counts. */}
                        <th className={THR} title={availableNote}>
                          Available kg
                        </th>
                        <th className={THR}>Dispatch kg</th>
                        <th className={THR}>Rolls / Pcs</th>
                        <th className={THR}>Basic ₹/kg</th>
                        <th className={THR}>Net ₹/kg incl. GST</th>
                        <th className={THR}>GSM</th>
                        <th className={TH}>Dia</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((c) => {
                        const l = lines[c.key];
                        if (!l) return null;
                        const rate = rateOf(c, l);
                        const net = netOf(rate, gst);
                        const bud = budgetOf(c, l);
                        const over = bud.approved != null && net > bud.approved + 1e-5;
                        const want = n(l.dispatch) ?? 0;
                        const short = shortOf.get(c.key);
                        const flatRows = c.is_flat_knit ? (c.flat_sizes ?? []) : [];
                        const flatPcs = flatRows.reduce((t, z) => t + Math.round(n(l.sizes?.[z.size_id]?.pcs ?? "") ?? 0), 0);
                        const steps = stepRatesOf(c, l);
                        const dyes = lineDyes(c, l);
                        const stepTyped = steps.some((s) => s.typed && s.card != null && Math.abs((n(s.rate) ?? 0) - s.card) > 1e-6);
                        const locked = processMode === "vendor" && vendorHasCards;
                        const avail = availOf(c);
                        const at = inputStageOf(c);
                        /* NO STOCK, NOTHING TO SEND (2026-11-25): a line with 0 kg at its input stage is dimmed and its
                           Dispatch reads "—" — unless a weight is already typed (a reopened draft), which stays and
                           shows On Hold as before. Flat knit types per size, so it is left as it is. */
                        const noStock = !flatRows.length && avail <= 0 && want <= 0;
                        const lead = anyDye ? 7 : 5; // the cells left of Dispatch kg — what a size row's label spans
                        /* MULTI-VENDOR: the route's steps this processor does not do — said, muted, under its own. */
                        const nextVendor = locked
                          ? (c.bom_route ?? []).filter((x) => !steps.some((s) => s.process_id === x.process_id && s.sub === (x.sub_category_id ?? "")))
                          : [];
                        /* THE BLANK ROW ADDS A STEP (Costing 5's rule, client 2026-11-21 "like the add in the costing
                           screen"): picking a process in it appends the step and a fresh blank stands under it. Shown
                           ONLY while the cursor is in this line's Process cell (user 2026-11-25, screenshot 104350:
                           no second line on a 1-step line) — or always, when the line has no step yet. */
                        const showTail = !locked && (processMode !== "single" || steps.length === 0);
                        const freeOptions = (own: string | null) => stepOptions.filter((o) => o.id === own || !steps.some((s) => stepId(s) === o.id));
                        const budgetChip =
                          bud.state === "loading" ? (
                            <span className="text-[11px] text-muted-foreground">budget …</span>
                          ) : bud.state === "failed" ? (
                            <span className="rounded-full bg-warning/10 px-1.5 text-[10.5px] font-semibold text-warning" title="The budget could not be read — change the line or reload to ask again">
                              budget ?
                            </span>
                          ) : bud.approved != null ? (
                            rate > 0 ? (
                              /* A MESSAGE, NEVER THE BUDGET FIGURE (client 2026-11-21). */
                              over ? (
                                <span className="rounded-full bg-danger/10 px-1.5 text-[10.5px] font-semibold text-danger">More than budget</span>
                              ) : (
                                <span className="rounded-full bg-success/10 px-1.5 text-[10.5px] font-semibold text-success">Within budget</span>
                              )
                            ) : null
                          ) : bud.hint ? (
                            <span
                              className="rounded-full bg-warning/10 px-1.5 text-[10.5px] font-semibold text-warning"
                              title={`Budget ${bud.hint.code ?? ""} is ${bud.hint.status} — not approved yet, so Delivery Now goes to the MD`}
                            >
                              Budget not approved
                            </span>
                          ) : (
                            <span className="rounded-full bg-warning/10 px-1.5 text-[10.5px] font-semibold text-warning">No budget</span>
                          );
                        return (
                          <Fragment key={c.key}>
                            <tr data-grid-row data-no-stock={noStock || undefined} className={noStock ? "opacity-70" : undefined}>
                              <td className={TD}>
                                {/* FABRIC · CATEGORY — two lines, the whole name on hover (Truncated). */}
                                <Truncated className="block px-2 pt-1 text-sm font-medium leading-tight" text={c.fabric_name} />
                                <Truncated
                                  className="block px-2 pb-1 text-xs leading-tight text-muted-foreground"
                                  text={
                                    [c.category_name, c.placed_kg > 0 ? `${fmtNumber(c.placed_kg)} kg on other deliveries` : null]
                                      .filter(Boolean)
                                      .join(" · ") || "—"
                                  }
                                />
                              </td>
                              {/* PROCESS | RATE — one row per step, stretched to the row's height (screenshot 104522), so a
                                  1-step line is one even field. Rates typed here, one place only (client 2026-11-21). */}
                              <td className={`${TD} h-px !align-top`} colSpan={2}>
                                <div className="group/pc flex h-full flex-col">
                                  {steps.map((st, si) => {
                                    const typedOver = st.typed && st.card != null && Math.abs((n(st.rate) ?? 0) - st.card) > 1e-6;
                                    const empty = !(n(st.rate) ?? 0);
                                    const fromCard = !empty && st.card != null && !typedOver;
                                    const name = stepName(st.process_id, st.sub);
                                    return (
                                      <div key={st.key} className="grid min-h-8 flex-1 border-t border-border first:border-t-0" style={{ gridTemplateColumns: split }}>
                                        <div className="group/step relative flex min-w-0 items-center border-r border-border">
                                          {locked ? (
                                            <span className="truncate px-2 text-xs font-semibold" title={name}>
                                              {name}
                                            </span>
                                          ) : (
                                            <Select
                                              compact
                                              aria-label={`Process, ${c.fabric_name}`}
                                              className="h-8 min-w-0 flex-1 text-xs font-semibold"
                                              value={stepId(st)}
                                              onChange={(e) => {
                                                const v = e.target.value;
                                                if (v) pickSteps(c.key, steps.map((s, i) => (i === si ? v : stepId(s))));
                                              }}
                                            >
                                              {freeOptions(stepId(st)).map((o) => (
                                                <option key={o.id} value={o.id}>
                                                  {o.label}
                                                </option>
                                              ))}
                                            </Select>
                                          )}
                                          {/* Remove: on hover for the mouse, Ctrl+Del from the keyboard (data-row-remove), off the
                                              Tab path. Single Process keeps its one step — it is changed, not removed. */}
                                          {!locked && processMode !== "single" ? (
                                            // button-shape: exempt -- a step row's small ✕, the same affordance as a grid row's Remove
                                            <button
                                              type="button"
                                              tabIndex={-1}
                                              data-row-remove
                                              aria-label={`Remove ${name}`}
                                              className="absolute right-5 rounded px-0.5 text-xs text-muted-foreground opacity-0 transition-opacity hover:text-danger group-hover/step:opacity-100"
                                              onClick={() => pickSteps(c.key, steps.filter((x) => x.key !== st.key).map(stepId))}
                                            >
                                              ✕
                                            </button>
                                          ) : null}
                                        </div>
                                        <div
                                          className="group/rate relative flex items-center"
                                          title={
                                            st.card != null
                                              ? `Confirmed ₹${fmtFixed(st.card, 2)}/kg — clear the box to take it back`
                                              : !vendorId
                                                ? "Pick the processor to read its rate card"
                                                : "No confirmed rate for this step — type it"
                                          }
                                        >
                                          {fromCard ? <span className="pointer-events-none absolute left-1.5 text-[11px] font-semibold text-success">✓</span> : null}
                                          <Input
                                            type="number"
                                            min="0"
                                            step="any"
                                            aria-label={`${name} rate per kg, ${c.fabric_name}`}
                                            className={`h-8 w-full text-right text-xs font-semibold tabular-nums ${typedOver ? "text-warning" : ""}`}
                                            value={st.rate}
                                            onChange={(e) => setStepRate(c.key, st.key, e.target.value)}
                                          />
                                          {/* What an empty rate waits for, in the box itself (placeholders are hidden app-wide). */}
                                          {empty ? (
                                            <span className="pointer-events-none absolute right-2 text-[11px] font-semibold text-warning group-focus-within/rate:hidden">type</span>
                                          ) : null}
                                        </div>
                                      </div>
                                    );
                                  })}
                                  {showTail ? (
                                    <div
                                      className={`min-h-8 border-t border-border first:border-t-0 ${steps.length ? "hidden group-focus-within/pc:grid" : "grid flex-1"}`}
                                      style={{ gridTemplateColumns: split }}
                                    >
                                      <div className="flex min-w-0 items-center border-r border-border">
                                        <Select
                                          compact
                                          aria-label={`Add a process, ${c.fabric_name}`}
                                          required={want > 0 && steps.length === 0}
                                          className="h-8 min-w-0 flex-1 text-xs"
                                          value=""
                                          onChange={(e) => {
                                            const v = e.target.value;
                                            if (v) pickSteps(c.key, [...steps.map(stepId), v]);
                                          }}
                                        >
                                          <option value=""></option>
                                          {freeOptions(null).map((o) => (
                                            <option key={o.id} value={o.id}>
                                              {o.label}
                                            </option>
                                          ))}
                                        </Select>
                                      </div>
                                      <div />
                                    </div>
                                  ) : null}
                                  {nextVendor.map((x) => (
                                    <span key={`${x.process_id}|${x.sub_category_id ?? ""}`} className="block border-t border-border px-2 py-0.5 text-[11px] text-muted-foreground">
                                      {`→ ${stepName(x.process_id, x.sub_category_id ?? "")} on the next vendor's DC`}
                                    </span>
                                  ))}
                                  {locked ? <span className="block border-t border-border px-2 py-0.5 text-[11px] text-muted-foreground">{"this processor's steps · locked"}</span> : null}
                                </div>
                              </td>
                              {/* COLOUR · SHADE NO — no Shade Group (user 2026-11-25): it is kept from the colour's last
                                  dyeing (it prices the dyeing step) and is never asked. */}
                              {anyDye && !dyes ? (
                                <td className={TD} colSpan={2}>
                                  <span className={`${CELL} text-center text-muted-foreground`}>not dyed</span>
                                </td>
                              ) : null}
                              {anyDye && dyes ? (
                                <td className={TD}>
                                  <Input
                                    aria-label="Target colour"
                                    value={l.colour}
                                    onChange={(e) => setLine(c.key, { colour: e.target.value })}
                                    onBlur={() => {
                                      // A typed colour dyed before takes its remembered shade group — only into an empty one.
                                      const remembered = shadeMemory[l.colour.trim().toUpperCase()];
                                      if (remembered && !l.shade) {
                                        pickShade(c, remembered);
                                        setLine(c.key, { shade_remembered: true });
                                      }
                                    }}
                                  />
                                </td>
                              ) : null}
                              {anyDye && dyes ? (
                                <td className={TD}>
                                  <Input aria-label="Shade No" required={want > 0} value={l.shade_no} onChange={(e) => setLine(c.key, { shade_no: e.target.value })} />
                                </td>
                              ) : null}
                              {/* PROGRAM · AVAILABLE — one value per cell (2026-11-25). Available: the kg, the stage under it;
                                  the full sentence and the stock at other stages on hover. */}
                              <td className={TD} data-cell="calc">
                                <span className={CELLR}>{fmtNumber(c.program_kg)}</span>
                              </td>
                              <td className={TD} data-cell="calc" title={[availText(c), stagesOf(c)].filter(Boolean).join("\n")}>
                                <span className={CELLR}>
                                  <span className={avail <= 0 || short ? "font-semibold text-danger" : undefined}>{fmtNumber(avail)}</span>
                                  <span className={`block truncate text-xs ${avail <= 0 ? "!text-danger" : "text-muted-foreground"}`}>{at}</span>
                                </span>
                              </td>
                              {flatRows.length ? (
                                /* Flat knit by size: the kg is the sizes' sum, typed on the rows beneath. */
                                <td className={`${TD} ${short ? "bg-danger/10" : ""}`} data-cell={short ? undefined : "calc"}>
                                  <span className={CELLR} title="Σ the sizes below">
                                    {want > 0 ? fmtNumber(want) : "—"}
                                    <span className="block text-xs text-muted-foreground">per size ▾</span>
                                  </span>
                                  {short ? <span className="block px-2 pb-1 text-right text-xs font-semibold text-danger">On hold · short {fmtNumber(short)}</span> : null}
                                </td>
                              ) : noStock ? (
                                <td className={TD} data-cell="calc" title={`No stock at ${at} — nothing to send yet`}>
                                  <span className={`${CELLR} text-muted-foreground`}>—</span>
                                </td>
                              ) : (
                                <td className={`${TD} ${short ? "bg-danger/10" : ""}`}>
                                  <Input type="number" min="0" step="any" aria-label="Dispatch weight (kg)" className="text-right" value={l.dispatch} onChange={(e) => setLine(c.key, { dispatch: e.target.value })} />
                                  {short ? <span className="block px-2 pb-1 text-right text-xs font-semibold text-danger">On hold · short {fmtNumber(short)}</span> : null}
                                </td>
                              )}
                              {flatRows.length ? (
                                <td className={TD} data-cell="calc">
                                  <span className={CELLR}>
                                    {fmtNumber(flatPcs)}
                                    <span className="block text-xs text-muted-foreground">pcs</span>
                                  </span>
                                </td>
                              ) : noStock ? (
                                <td className={TD} data-cell="calc">
                                  <span className={`${CELLR} text-muted-foreground`}>—</span>
                                </td>
                              ) : (
                                <td className={TD}>
                                  {c.is_flat_knit ? (
                                    <Input type="number" min="1" step="1" aria-label="Pieces" className="text-right" required={want > 0} value={l.pieces ?? ""} onChange={(e) => setLine(c.key, { pieces: e.target.value })} />
                                  ) : (
                                    <Input type="number" min="0" step="1" aria-label="Rolls" className="text-right" value={l.rolls} onChange={(e) => setLine(c.key, { rolls: e.target.value })} />
                                  )}
                                </td>
                              )}
                              {/* BASIC — READ-ONLY, THE STEPS' Σ: amber when any step was typed over its card. */}
                              <td className={TD} data-cell="calc" title={steps.length > 1 ? "Σ the steps' rates" : "The step's rate"}>
                                <span className={`${CELLR} ${stepTyped ? "font-semibold text-warning" : ""}`}>
                                  {rate > 0 ? fmtFixed(rate, 2) : <span className="text-muted-foreground">—</span>}
                                  {steps.length > 1 ? <span className="block text-xs font-normal text-muted-foreground">Σ {steps.length} steps</span> : null}
                                </span>
                              </td>
                              {/* NET — ONE FIGURE AND ONE CHIP (2026-11-25): "incl. GST" lives in the header now. */}
                              <td className={`${TD} ${over ? "bg-danger/10" : ""}`} data-cell={over ? undefined : "calc"}>
                                <span
                                  className={`${CELLR} font-semibold ${over ? "text-danger" : ""}`}
                                  title={rate > 0 ? `Net = Basic ₹${fmtFixed(rate, 2)} + ${gstPct || 0}% GST` : "Net = Basic + GST — enter the rate first"}
                                >
                                  {/* No rate yet: the chip alone — a "—" above it only added a line (screenshot 4334). */}
                                  {rate > 0 ? fmtMoney(net) : null}
                                  <span className="block whitespace-nowrap font-normal">{budgetChip}</span>
                                </span>
                              </td>
                              <td className={TD}>
                                <Input type="number" min="0" step="any" aria-label="Target GSM" className="text-right" value={l.gsm} onChange={(e) => setLine(c.key, { gsm: e.target.value })} />
                              </td>
                              <td className={TD}>
                                <Input aria-label="Target dia / width" value={l.dia} onChange={(e) => setLine(c.key, { dia: e.target.value })} />
                              </td>
                            </tr>
                            {/* FLAT KNIT SIZE ROWS — always open under their line (client: "inline, no popup"). */}
                            {flatRows.map((z) => {
                              const v = l.sizes?.[z.size_id] ?? { pcs: "", kg: "" };
                              return (
                                <tr key={`${c.key}#${z.size_id}`} data-grid-row className="bg-muted/10">
                                  <td className={TD} colSpan={lead}>
                                    <span className={`${CELL} pl-6 text-muted-foreground`}>
                                      └ Size <span className="font-semibold text-foreground">{z.size_name}</span>
                                      {z.planned_pcs > 0 ? ` · planned ${fmtNumber(z.planned_pcs)} pcs` : ""}
                                    </span>
                                  </td>
                                  <td className={TD}>
                                    <Input type="number" min="0" step="any" aria-label={`${z.size_name} weight (kg)`} className="text-right" value={v.kg} onChange={(e) => setSize(c, z.size_id, { kg: e.target.value })} />
                                  </td>
                                  <td className={TD}>
                                    <Input
                                      type="number"
                                      min="0"
                                      step="1"
                                      aria-label={`${z.size_name} pieces`}
                                      className="text-right"
                                      required={(n(v.kg) ?? 0) > 0}
                                      value={v.pcs}
                                      onChange={(e) => setSize(c, z.size_id, { pcs: e.target.value })}
                                    />
                                  </td>
                                  <td className={TD} colSpan={4} />
                                </tr>
                              );
                            })}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {/* MULTI-VENDOR FOLD: the lines that are not this processor's, named once — never a row of dead inputs. */}
              {elsewhere.length ? (
                <p className="border-t border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                  {`${elsewhere.length} line${elsewhere.length === 1 ? " is" : "s are"} not this processor's and go${elsewhere.length === 1 ? "es" : ""} on the next vendor's DC: `}
                  {elsewhere.map((c) => [c.fabric_name, c.colour].filter(Boolean).join(" · ")).join(", ")}
                </p>
              ) : null}
            </section>
          );
        })}

        {/* REMARKS & TRANSPORT (client 2026-11-20): Vehicle No left the header to sit with the other transport
            facts, beside Remarks; LR No and Driver Phone (0925) print on the DC. */}
        <section className="space-y-2 rounded-lg border border-border p-3">
          {/* MORE THAN BUDGET — THE REASON (0932): only while a line is above its budget or has none. */}
          {overBudget.length || noBudget.length ? (
            <BudgetReasonField
              id="pd-budget-reason"
              pick={reasonPick}
              note={reasonNote}
              onPick={setReasonPick}
              onNote={setReasonNote}
              noBudgetOnly={overBudget.length === 0}
            />
          ) : null}
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Remarks &amp; transport</p>
          <FieldRow>
            <Field label="Vehicle No" w="range" htmlFor="pd-veh">
              <Input id="pd-veh" value={vehicle} onChange={(e) => setVehicle(e.target.value)} />
            </Field>
            <Field label="Transporter" w="party" htmlFor="pd-transporter">
              <Input id="pd-transporter" value={transporter} onChange={(e) => setTransporter(e.target.value)} />
            </Field>
            <Field label="LR / Lorry No" w="range" htmlFor="pd-lr">
              <Input id="pd-lr" value={lrNo} onChange={(e) => setLrNo(e.target.value)} />
            </Field>
            <Field label="Driver Phone" w="code" htmlFor="pd-driver">
              <Input id="pd-driver" type="tel" value={driverPhone} onChange={(e) => setDriverPhone(e.target.value)} />
            </Field>
          </FieldRow>
          <DocRemarksLine maxWidthClass="max-w-none" value={notes} onChange={setNotes} />
        </section>
      </div>

      <div className={`${DOC_BOTTOM_BAR} mt-auto`} data-focus-region="footer" style={{ paddingRight: "5rem" }}>
        {(overBudget.length || noBudget.length) && !problems.length ? (
          <span className="text-sm text-danger">
            {[
              overBudget.length ? `${overBudget.length} line${overBudget.length === 1 ? "" : "s"} more than budget` : null,
              noBudget.length ? `${noBudget.length} line${noBudget.length === 1 ? "" : "s"} without an approved budget` : null,
            ]
              .filter(Boolean)
              .join(" · ")}{" "}
            — Delivery Now sends it to the MD
          </span>
        ) : null}
        {tried && (problems.length || reasonMissing) ? (
          <span className="text-sm font-medium text-danger">{[...problems, ...(reasonMissing ? ["Say why the rate is more than budget"] : [])].join(" · ")}</span>
        ) : null}
        <div className="ml-auto flex items-center gap-3">
          {outKg > 0 ? (
            <span role="status" className="flex items-center gap-1.5 text-sm">
              <PackageCheck aria-hidden className="size-4 shrink-0 text-primary" />
              <span className="font-semibold tabular-nums">{`${fmtNumber(outKg)} kg`}</span>
              <span className="text-xs text-muted-foreground">
                {[outRolls ? `${outRolls} roll${outRolls === 1 ? "" : "s"}` : null, outPcs ? `${outPcs} pcs` : null, `${live.length} line${live.length === 1 ? "" : "s"}`]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
          ) : null}
          <Button type="button" variant="outline" disabled={isPending} onClick={() => router.push(draft ? `/process/processing-delivery/${draft.id}` : "/process/processing-delivery")}>
            Cancel
          </Button>
          <Button type="button" variant="outline" disabled={isPending || (tried && !!problems.length)} onClick={() => submit(false)}>
            {draft ? "Save Changes" : "Save Draft"}
          </Button>
          <Button type="button" disabled={isPending || (tried && !!problems.length)} onClick={() => submit(true)}>
            {isPending ? "Working…" : "Delivery Now"}
          </Button>
        </div>
      </div>
    </div>
  );
}

