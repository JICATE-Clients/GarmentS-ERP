"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Field, FieldRow, FIELD_WIDTH_CSS } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { DetailSection } from "@/components/masters/detail-section";
import { ChildGrid, type ChildGridColumn } from "@/components/masters/child-grid";
import { MasterListShell } from "@/components/masters/master-list-shell";
import { StatusPill } from "@/components/ui/status-pill";
import { useToast } from "@/components/ui/toast";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { activeTone } from "@/lib/ui/status-tone";
import { fmtDate, fmtFixed } from "@/lib/format";
import type { Column } from "@/components/ui/data-table";
import { deleteRateConfirmation, saveRateConfirmation } from "@/lib/process/rate-confirmation-actions";
import {
  DEFAULT_GST_PCT,
  KEY_LABELS,
  PRICING_LABELS,
  SHADE_GROUPS,
  VALIDITY_LABELS,
  lineKeyOf,
  netOf,
  type PricingMode,
  type RateConfirmation,
  type Validity,
} from "@/lib/process/rate-confirmation-types";

type Perms = { canCreate: boolean; canEdit: boolean; canDelete: boolean };
type Opt = { id: string; name: string; inactive?: boolean };
type Vendors = { all: { id: string; name: string }[]; byMode: Record<PricingMode, string[]> };
/** `ref` is the line's key: a category id, a shade-group code or a process id — by the mode. */
type Line = { key: string; ref: string; basic: string; gst: string; previous_net: number | null };

const n = (v: string) => {
  const x = Number(v);
  return v.trim() === "" || !Number.isFinite(x) ? null : x;
};
const money = (v: number) => `₹${fmtFixed(v, 2)}`;
/** A read-only figure in a grid cell: right-aligned and centred on the row's control height
 *  (screenshot 4233: "First rate" sat at the top of its cell, the "—" beside it in the middle). */
const READ_CELL = "flex min-h-9 items-center justify-end px-2 text-sm tabular-nums";
const MODES: PricingMode[] = ["category", "shade", "process"];
const VENDOR_WORD: Record<PricingMode, string> = { category: "Knitter", shade: "Dyer", process: "Processor" };

/**
 * PROCESS ▸ RATE CONFIRMATION (DB 0859; spec "Rate Confirmation & Over-Budget Approval System"
 * §4–§6, user 2026-11-17). A job-work vendor's agreed rates, confirmed before orders are placed,
 * priced one of three ways (user 2026-11-17: "Pricing missing … colour wise, process wise"):
 *   Category-wise (Knitting)  — a rate per fabric CATEGORY; a Knitting Order fills its Basic Rate
 *                               from it (§4.2).
 *   Colour-wise (Dyeing)      — a rate per SHADE GROUP: the five groups always listed (§5.2),
 *                               a group left blank is not priced.
 *   Process-wise (Finishing)  — a flat rate per PROCESS (compacting, stentering, printing …).
 * Each line: Basic + GST % → Net (D5), and the vendor's previous confirmed Net Rate beside it.
 * Dyeing and finishing ORDERS start reading their rates in Phases 3–4; the card is here now.
 *
 * No MD approval (D1): saved is confirmed. The budget check sits on the ORDER, where the quantity
 * and the RE's margin are known.
 */
// dup-check: exempt -- a DATED rate card: the same vendor and key confirmed again on a later
// date is how a rate is revised (the newest in force wins), and the header's number is
// auto-given, so nothing typed here identifies the record.
export function RateConfirmationScreen({
  rows,
  vendors,
  categories,
  processes,
  orders,
  today,
  perms,
}: {
  rows: RateConfirmation[];
  vendors: Vendors;
  categories: Opt[];
  processes: Opt[];
  orders: { id: string; order_number: string | null }[];
  today: string;
  perms: Perms;
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<RateConfirmation | null>(null);
  const [mode, setMode] = useState<PricingMode>("category");
  const [vendorId, setVendorId] = useState("");
  const [validity, setValidity] = useState<Validity>("until_further_notice");
  const [reId, setReId] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [confirmedOn, setConfirmedOn] = useState(today);
  const [remarks, setRemarks] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [baseline, setBaseline] = useState("");
  const keySeq = useRef(0);
  const lineOf = (ref = "", basic = "", gst = String(DEFAULT_GST_PCT), previous_net: number | null = null): Line => ({
    key: `rl-${keySeq.current++}`,
    ref,
    basic,
    gst,
    previous_net,
  });

  const snap = (m: PricingMode, v: string, val: string, re: string, until: string, on: string, rem: string, ls: Line[]) =>
    JSON.stringify([m, v, val, re, until, on, rem, ls.map((l) => [l.ref, l.basic, l.gst])]);
  const dirty = open && snap(mode, vendorId, validity, reId, validUntil, confirmedOn, remarks, lines) !== baseline;
  useUnsavedGuard(dirty || isPending);

  /** The vendor's latest confirmed Net Rate for a key in a mode, before `before` (or ever). */
  const lastNetOf = (m: PricingMode, vendor: string, ref: string, before?: RateConfirmation | null): number | null => {
    const hit = rows
      .filter((r) => r.vendor_id === vendor && r.pricing_mode === m && r.id !== before?.id)
      .filter((r) => !before || r.confirmed_on < before.confirmed_on || (r.confirmed_on === before.confirmed_on && r.created_at < before.created_at))
      .sort((a, b) => (a.confirmed_on === b.confirmed_on ? (a.created_at < b.created_at ? 1 : -1) : a.confirmed_on < b.confirmed_on ? 1 : -1))
      .flatMap((r) => r.lines.filter((l) => lineKeyOf(l) === ref))[0];
    return hit ? netOf(hit.basic_rate, hit.gst_rate_pct) : null;
  };

  /** A new card's grid: the five shade groups listed (§5.2), else one row to type into. */
  const seedLines = (m: PricingMode, vendor: string): Line[] =>
    m === "shade" ? SHADE_GROUPS.map((g) => lineOf(g.value, "", String(DEFAULT_GST_PCT), vendor ? lastNetOf("shade", vendor, g.value) : null)) : [lineOf()];

  /** Each mode's vendors: those whose master links them to that kind of process; none linked yet → every approved vendor. */
  const vendorsFor = (m: PricingMode) => {
    const ids = new Set(vendors.byMode[m]);
    return ids.size ? { list: vendors.all.filter((v) => ids.has(v.id)), fallback: false } : { list: vendors.all, fallback: true };
  };

  function openAdd() {
    const seeded = seedLines("category", "");
    setEdit(null);
    setMode("category");
    setVendorId("");
    setValidity("until_further_notice");
    setReId("");
    setValidUntil("");
    setConfirmedOn(today);
    setRemarks("");
    setLines(seeded);
    setBaseline(snap("category", "", "until_further_notice", "", "", today, "", seeded));
    setOpen(true);
  }
  function openEdit(r: RateConfirmation) {
    let ls = r.lines.map((l) => lineOf(lineKeyOf(l), String(l.basic_rate), String(l.gst_rate_pct), l.previous_net));
    if (r.pricing_mode === "shade") {
      // Every group listed, the priced ones with their rate.
      ls = SHADE_GROUPS.map((g) => ls.find((l) => l.ref === g.value) ?? lineOf(g.value, "", String(DEFAULT_GST_PCT), lastNetOf("shade", r.vendor_id, g.value, r)));
    }
    if (!ls.length) ls = [lineOf()];
    setEdit(r);
    setMode(r.pricing_mode);
    setVendorId(r.vendor_id);
    setValidity(r.validity);
    setReId(r.sales_order_id ?? "");
    setValidUntil(r.valid_until ?? "");
    setConfirmedOn(r.confirmed_on);
    setRemarks(r.remarks ?? "");
    setLines(ls);
    setBaseline(snap(r.pricing_mode, r.vendor_id, r.validity, r.sales_order_id ?? "", r.valid_until ?? "", r.confirmed_on, r.remarks ?? "", ls));
    setOpen(true);
  }
  /** A new card changing its pricing: the grid starts again for that mode, and a vendor who does not do it is cleared. */
  function changeMode(m: PricingMode) {
    setMode(m);
    const keep = vendorsFor(m).list.some((v) => v.id === vendorId) ? vendorId : "";
    setVendorId(keep);
    setLines(seedLines(m, keep));
  }
  function changeVendor(v: string) {
    setVendorId(v);
    setLines((ls) => ls.map((l) => ({ ...l, previous_net: v && l.ref ? lastNetOf(mode, v, l.ref, edit) : null })));
  }
  const setLine = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const what = KEY_LABELS[mode].toLowerCase();
  // A line is a key with a rate; a shade group left blank is simply not priced.
  const typed = lines.filter((l) => (mode === "shade" ? l.basic.trim() !== "" : l.ref || l.basic.trim()));
  const problem = (() => {
    if (!vendorId) return `Pick the ${VENDOR_WORD[mode].toLowerCase()}`;
    if (!confirmedOn) return "Enter the Confirmed On date";
    if (validity === "this_order" && !reId) return "Pick the RE this rate is for";
    if (validity === "until_date" && !validUntil) return "Enter the Valid Until date";
    if (validity === "until_date" && validUntil < confirmedOn) return "Valid Until cannot be before Confirmed On";
    if (!typed.length) return `Enter a rate for at least one ${what}`;
    if (typed.some((l) => !l.ref)) return `Every line needs its ${what}`;
    if (typed.some((l) => !((n(l.basic) ?? 0) > 0))) return "Every Basic Rate must be more than 0";
    if (typed.some((l) => { const g = n(l.gst); return g == null || g < 0 || g > 28; })) return "GST % must be between 0 and 28";
    return null;
  })();

  function submit() {
    if (problem) return;
    start(async () => {
      const res = await saveRateConfirmation(edit?.id ?? null, {
        vendor_id: vendorId,
        pricing_mode: mode,
        validity,
        sales_order_id: validity === "this_order" ? reId : null,
        valid_until: validity === "until_date" ? validUntil : null,
        confirmed_on: confirmedOn,
        remarks: remarks.trim() || null,
        lines: typed.map((l) => ({ key: l.ref, basic_rate: n(l.basic) ?? 0, gst_rate_pct: n(l.gst) ?? 0 })),
      });
      if (!res.ok) return toastError(res.error);
      success(
        edit
          ? "Rate confirmation updated"
          : mode === "category"
            ? "Rates confirmed — new Knitting Orders for this knitter pick them up"
            : "Rates confirmed",
      );
      setOpen(false);
      router.refresh();
    });
  }
  function remove(r: RateConfirmation) {
    start(async () => {
      const res = await deleteRateConfirmation(r.id);
      if (!res.ok) return toastError(res.error);
      success(`${r.code ?? "Rate confirmation"} deleted`);
      router.refresh();
    });
  }

  const validityText = (r: RateConfirmation) =>
    r.validity === "this_order" ? `This Order · ${r.re_no ?? "RE"}` : r.validity === "until_date" ? `Until ${r.valid_until ? fmtDate(r.valid_until) : "—"}` : "Until Further Notice";

  const columns: Column<RateConfirmation>[] = [
    { header: "Confirmation No", cell: (r) => <span className="font-mono text-sm">{r.code ?? "—"}</span> },
    { header: "Vendor", cell: (r) => <span className="text-sm">{r.vendor_name ?? "—"}</span> },
    { header: "Pricing", cell: (r) => <span className="text-sm">{PRICING_LABELS[r.pricing_mode]}</span> },
    {
      header: "Rates",
      cell: (r) => (
        <span className="text-sm">
          {r.lines
            .slice(0, 3)
            .map((l) => `${l.key_label} ${money(netOf(l.basic_rate, l.gst_rate_pct))}`)
            .join(" · ")}
          {r.lines.length > 3 ? <span className="block text-xs text-muted-foreground">+{r.lines.length - 3} more</span> : null}
        </span>
      ),
    },
    { header: "Confirmed On", cell: (r) => <span className="text-sm">{fmtDate(r.confirmed_on)}</span> },
    { header: "Validity", cell: (r) => <span className="text-sm">{validityText(r)}</span> },
    { header: "Status", cell: (r) => <StatusPill tone={activeTone(r.in_force)}>{r.in_force ? "In force" : "Expired"}</StatusPill> },
  ];

  const vf = vendorsFor(mode);
  const vendorOptions: Opt[] = [...vf.list];
  if (edit && vendorId === edit.vendor_id && !vendorOptions.some((v) => v.id === vendorId)) {
    vendorOptions.push({ id: edit.vendor_id, name: `${edit.vendor_name ?? "Vendor"} (no longer listed)`, inactive: true });
  }
  const reOptions = [...orders];
  if (edit?.sales_order_id && !reOptions.some((o) => o.id === edit.sales_order_id)) {
    reOptions.push({ id: edit.sales_order_id, order_number: edit.re_no });
  }
  const keyOptions = mode === "category" ? categories : processes;

  // Every column a vocabulary width, `tableFrom="4xl"` on the tag (AGENTS.md "Build the UI
  // compact the first time"): party 200 + code 144 + hug 88 + range 112 + code 144 = 688px.
  const rateColumns: ChildGridColumn<Line>[] = [
    {
      header: KEY_LABELS[mode],
      width: FIELD_WIDTH_CSS.party,
      required: mode !== "shade",
      unique: (l) => l.ref || null,
      cell: (l) =>
        mode === "shade" ? (
          // The five groups are fixed rows (§5.2) — named, not picked.
          <span className="flex min-h-9 flex-col justify-center px-2 text-sm" title={SHADE_GROUPS.find((g) => g.value === l.ref)?.hint}>
            <span className="font-medium">{SHADE_GROUPS.find((g) => g.value === l.ref)?.label ?? "—"}</span>
          </span>
        ) : (
          <Select
            aria-label={KEY_LABELS[mode]}
            value={l.ref}
            required
            onChange={(e) => setLine(l.key, { ref: e.target.value, previous_net: vendorId && e.target.value ? lastNetOf(mode, vendorId, e.target.value, edit) : null })}
          >
            <option value=""></option>
            {keyOptions
              .filter((c) => !c.inactive || c.id === l.ref)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.inactive ? `${c.name} (inactive)` : c.name}
                </option>
              ))}
          </Select>
        ),
    },
    {
      header: "Basic Rate (₹/kg)",
      width: FIELD_WIDTH_CSS.code,
      required: mode !== "shade",
      align: "right",
      cell: (l) => (
        <Input
          type="number"
          min="0"
          step="any"
          aria-label="Basic rate per kg"
          className="text-right"
          value={l.basic}
          onChange={(e) => setLine(l.key, { basic: e.target.value })}
          required={mode !== "shade"}
        />
      ),
    },
    {
      header: "GST %",
      width: FIELD_WIDTH_CSS.hug,
      align: "right",
      cell: (l) => <Input type="number" min="0" max="28" step="any" aria-label="GST %" className="text-right" value={l.gst} onChange={(e) => setLine(l.key, { gst: e.target.value })} />,
    },
    {
      header: "Net Rate (₹/kg)",
      width: FIELD_WIDTH_CSS.range,
      align: "right",
      cell: (l) => {
        const b = n(l.basic);
        return <span className={`${READ_CELL} font-semibold`}>{b ? money(netOf(b, n(l.gst) ?? 0)) : "—"}</span>;
      },
    },
    {
      header: "Previous Net Rate",
      width: FIELD_WIDTH_CSS.code,
      align: "right",
      cell: (l) => {
        const b = n(l.basic);
        const now = b ? netOf(b, n(l.gst) ?? 0) : null;
        const up = l.previous_net != null && now != null && now > l.previous_net + 1e-6;
        return (
          <span className={`${READ_CELL} ${up ? "text-danger" : "text-muted-foreground"}`} title={up ? "Higher than the last confirmed rate" : undefined}>
            {l.previous_net == null ? "First rate" : money(l.previous_net)}
            {up ? " ▲" : ""}
          </span>
        );
      },
    },
  ];

  return (
    <>
      <MasterListShell<RateConfirmation>
        rows={rows}
        getKey={(r) => r.id}
        perms={perms}
        searchText={(r) => [r.code, r.vendor_name, r.re_no, PRICING_LABELS[r.pricing_mode], ...r.lines.map((l) => l.key_label)].filter(Boolean).join(" ")}
        searchPlaceholder="Search confirmation, vendor, category, shade or process…"
        columns={columns}
        addLabel="+ Add Rate Confirmation"
        onAdd={openAdd}
        actions={{ onEdit: openEdit, onDelete: remove, menuAs: "icons" }}
        rowLabel={(r) => r.code ?? "rate confirmation"}
        empty="No rates confirmed yet. Confirm a knitter's rates and new Knitting Orders fill their Basic Rate by themselves."
        mobile={{
          title: (r) => `${r.code ?? "—"} · ${r.vendor_name ?? "—"}`,
          meta: (r) => `${PRICING_LABELS[r.pricing_mode]} · ${fmtDate(r.confirmed_on)} · ${validityText(r)} · ${r.lines.length} rate${r.lines.length === 1 ? "" : "s"}`,
          onEdit: openEdit,
          onDelete: remove,
        }}
        isPending={isPending}
      />

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={edit ? `Edit ${edit.code ?? "Rate Confirmation"}` : "New Rate Confirmation"}
        footer={
          <>
            {problem && typed.length ? <span className="mr-auto text-sm text-danger">{problem}</span> : null}
            <Button variant="outline" size="md" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button size="md" disabled={isPending || !!problem} onClick={submit}>
              {isPending ? "Saving…" : "Save rate confirmation"}
            </Button>
          </>
        }
      >
        {/* ONE ROW, ONE CAP (user 2026-11-17: the header "in single row"; screenshot 4233: both
            sections the same width). The row: code 144 + term 176 + party 200 + code 144 + term 176
            (Validity) + term 176 (RE No; Valid Until is code 144) + term 176 (Remarks) = 1192, + 6 ×
            12px gaps = 1264, + 2 × 10px padding = 1284px → 81rem. It wraps on a narrower pane.
            The grid below needs ≥ 896px of container to draw as a TABLE (`tableFrom="4xl"`; a
            784px cap once kept it as stacked cards — "this as table"); 81rem leaves it 1276px. */}
        <DetailSection label="Confirmation" cols={1} className="max-w-[81rem]">
          <FieldRow>
            <Field label="Confirmation No" w="code">
              <Input readOnly value={edit?.code ?? "(auto)"} />
            </Field>
            {/* PRICING FIRST (user 2026-11-17: "Pricing missing … colour wise, process wise"): it
                decides which vendors are offered and what each line is priced by. Fixed once saved —
                a card's lines mean a category, a shade group or a process, never two of them. */}
            <Field label="Pricing" required w="term" htmlFor="rc-mode">
              <Select id="rc-mode" value={mode} disabled={!!edit} onChange={(e) => changeMode(e.target.value as PricingMode)}>
                {MODES.map((m) => (
                  <option key={m} value={m}>
                    {PRICING_LABELS[m]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={VENDOR_WORD[mode]}
              required
              w="party"
              htmlFor="rc-vendor"
              hint={vf.fallback ? `No vendor is marked as a ${VENDOR_WORD[mode].toLowerCase()} yet — all approved vendors are listed` : undefined}
            >
              <Select id="rc-vendor" value={vendorId} required onChange={(e) => changeVendor(e.target.value)}>
                <option value=""></option>
                {vendorOptions.map((v) => (
                  <option key={v.id} value={v.id} disabled={v.inactive && v.id !== vendorId}>
                    {v.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Confirmed On" required w="code" htmlFor="rc-on">
              <Input id="rc-on" type="date" required value={confirmedOn} onChange={(e) => setConfirmedOn(e.target.value)} />
            </Field>
            {/* A SELECT, NOT THREE RADIOS (user 2026-11-17, screenshot 4233): "This Order / Until a
                Date / Until Further Notice" wrapped to two lines each and dropped RE No and Remarks
                below the row's line. */}
            <Field label="Validity" w="term" htmlFor="rc-validity">
              <Select id="rc-validity" value={validity} onChange={(e) => setValidity(e.target.value as Validity)}>
                {(Object.keys(VALIDITY_LABELS) as Validity[]).map((v) => (
                  <option key={v} value={v}>
                    {VALIDITY_LABELS[v]}
                  </option>
                ))}
              </Select>
            </Field>
            {validity === "this_order" ? (
              <Field label="RE No" required w="term" htmlFor="rc-re">
                <Select id="rc-re" value={reId} required onChange={(e) => setReId(e.target.value)}>
                  <option value=""></option>
                  {reOptions.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.order_number ?? "(no RE No)"}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : validity === "until_date" ? (
              <Field label="Valid Until" required w="code" htmlFor="rc-until">
                <Input id="rc-until" type="date" required min={confirmedOn} value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
              </Field>
            ) : null}
            <Field label="Remarks" w="term" htmlFor="rc-remarks">
              <Input id="rc-remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
            </Field>
          </FieldRow>
        </DetailSection>

        <DetailSection label={`Rates by ${KEY_LABELS[mode].toLowerCase()}`} className="max-w-[81rem]">
          {/* Colour-wise lists the five shade groups as fixed rows — no add, no remove (§5.2). */}
          <ChildGrid<Line>
            columns={rateColumns}
            rows={lines}
            frameless
            tableFrom="4xl"
            hideAdd={mode === "shade"}
            hideRemove={mode === "shade"}
            onAdd={() => setLines((ls) => [...ls, lineOf()])}
            onRemove={(l) => setLines((ls) => ls.filter((x) => x.key !== l.key))}
            addLabel={`+ Add ${what}`}
          />
          {mode === "shade" ? <p className="mt-1.5 text-xs text-muted-foreground">A shade group left without a rate is not priced on this card.</p> : null}
        </DetailSection>
      </Sheet>
    </>
  );
}
