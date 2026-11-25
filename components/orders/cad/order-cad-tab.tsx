"use client";

/**
 * Order Entry ▸ CAD — this order's CAD lifecycle, per style (user 2026-09-24:
 * "Both" — the CAD team keeps the cross-order list on Orders ▸ CAD ▸ CAD
 * Lifecycle; the merchandiser reads and acts on ONE order here without
 * leaving it).
 *
 * THE SAME STEPS, NOT A COPY. The step forms (shown in place here, as sheets on
 * the list — cad-form-frame.tsx), the corrections menu and the history come
 * from `useCadActions` and `cad-sheets.tsx`, which the listing uses too — so a
 * style can never be offered one step here and another there.
 *
 * ITS OWN COMPONENT, READING ITS OWN ROWS (`getOrderCad`). The order editor
 * returns early above ~19,000 lines and must not grow a hook below that return
 * (AGENTS.md "Hooks above every early return"); a component rendered in a
 * section owns its hooks. Same shape as the Fabric BOM's T&A tab.
 *
 * A SEPARATE DOCUMENT INSIDE THE ORDER (`SeparateDocumentScope`). CAD records
 * are outside the order lock (0576 left them out, 0628 kept it so): a buyer's
 * rework arrives after approval too. So on an approved order this tab still
 * works — through its own buttons, since the order's Save is refused there.
 * On an order that CAN be saved the forms have no buttons: the order's Save
 * writes the CAD step too (withOrderSave, user 2026-09-30). The Eye's
 * read-only view passes `canEdit={false}` and the tab shows, never acts.
 */

import { useCallback, useEffect, useState } from "react";
import { RowActions } from "@/components/ui/row-actions";
import { StatusPill } from "@/components/ui/status-pill";
import { Field, FieldRow, SeparateDocumentScope } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { fmtDate } from "@/lib/format";
import { readOrderCad, recallOrderCad } from "@/lib/orders/order-tab-reads";
import {
  CAD_STATE_META,
  cadNextStep,
  latestVersion,
  patternStatusMeta,
  type CadStyleRow,
  type PatternMakerRow,
} from "@/lib/orders/cad-lifecycle/types";
import { useCadActions } from "./use-cad-actions";
import { getCadPatternMakers, setCadPatternLock } from "@/lib/orders/cad-lifecycle/actions";
import { Toggle } from "@/components/ui/toggle";
import { useToast } from "@/components/ui/toast";
import { NEW_ORDER_CAD } from "./cad-pending";
import { SectionBody } from "@/components/masters/master-full-screen";
import { DetailSection } from "@/components/masters/detail-section";
import { AllocationSheet, DecisionSheet } from "./cad-sheets";
import { OrderSheetAction } from "./cad-pattern-fields";

/** A style as the order editor holds it before the order is saved. */
export type DraftCadStyle = { style_ref_no: string; style_description: string; layout_type: string | null };

export function OrderCadTab({
  orderId,
  canEdit,
  withOrderSave = false,
  draftStyles = [],
}: {
  orderId: string | null;
  canEdit: boolean;
  /** The order's Save writes the CAD step (cad-pending.ts); false on a locked order. */
  withOrderSave?: boolean;
  /**
   * A NEW ORDER'S STYLES, straight from Order Info (user 2026-09-30: the CAD
   * tab must work "while order entry also", not only after the first Save).
   * Read only while `orderId` is null.
   */
  draftStyles?: DraftCadStyle[];
}) {
  const [data, setData] = useState<{
    forOrder: string;
    rows: CadStyleRow[];
    employees: PatternMakerRow[];
    canEdit: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A new order has no saved styles to read — only who may be assigned.
  const [makers, setMakers] = useState<{ employees: PatternMakerRow[]; canEdit: boolean } | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!orderId) return;
    let cancelled = false;
    // A GET route, usually already in flight or answered — the order screen
    // starts it when the order opens (`lib/orders/order-tab-reads.ts`).
    void readOrderCad(orderId).then((r) => {
      if (cancelled) return;
      if (r.ok) {
        setError(null);
        setData({ forOrder: orderId, rows: r.rows, employees: r.employees, canEdit: r.canEdit });
      } else setError(r.error);
    });
    return () => {
      cancelled = true;
    };
  }, [orderId, tick]);

  useEffect(() => {
    if (orderId || makers) return;
    let cancelled = false;
    void getCadPatternMakers().then((r) => {
      if (cancelled) return;
      if (r.ok) setMakers({ employees: r.employees, canEdit: r.canEdit });
      else setError(r.error);
    });
    return () => {
      cancelled = true;
    };
  }, [orderId, makers]);

  // Until this mount's own read lands, paint the last answer remembered for
  // the order, so a return to the tab (it remounts each time) is immediate.
  const remembered = orderId ? recallOrderCad(orderId) : undefined;
  /* A NEW ORDER: one row per style typed on Order Info, nothing assigned yet.
     Its assignments park under NEW_ORDER_CAD and are written by the order's
     first Save, against the id that Save returns (cad-pending.ts). */
  const draftRows: CadStyleRow[] = [];
  if (!orderId) {
    const seen = new Set<string>();
    for (const d of draftStyles) {
      const ref = d.style_ref_no.trim();
      if (!ref || seen.has(ref.toUpperCase())) continue;
      seen.add(ref.toUpperCase());
      draftRows.push(draftCadRow(d, ref));
    }
  }
  const current = !orderId
    ? makers
      ? { forOrder: NEW_ORDER_CAD, rows: draftRows, employees: makers.employees, canEdit: makers.canEdit }
      : null
    : data && data.forOrder === orderId
      ? data
      : remembered?.ok
        ? { forOrder: orderId, rows: remembered.rows, employees: remembered.employees, canEdit: remembered.canEdit }
        : null;
  const editable = canEdit && !!current?.canEdit;
  const cad = useCadActions({ employees: current?.employees ?? [], canEdit: editable, onChanged: reload, assignOnly: true });
  // THE STYLE WHOSE FORM IS SHOWN IN PLACE (user 2026-09-25, screenshot 3059).
  // Declared ABOVE the early returns (AGENTS.md "Hooks above every early
  // return"). Null = the first style that still has a step to take.
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  // Bumped after each saved step so the form remounts from the fresh record —
  // Assign → Send → Approval follow one another without a click in between.
  const [formNonce, setFormNonce] = useState(0);
  /* PATTERN LOCK (0733, user 2026-10-16) — does this order's Pattern Sheet
     lock and fill Fabric BOM? Saved the moment it is flipped: CAD is outside
     the order lock, so the switch must work on an approved order too, where
     the order's Save is refused. Saved orders only — a new order has no row
     to hang it on, and no Fabric BOM yet. Declared above the early returns. */
  const [lock, setLock] = useState<{ forOrder: string; locked: boolean; canEdit: boolean } | null>(null);
  const [lockSaving, setLockSaving] = useState(false);
  // The order whose lock could not be read — the row then stands down, as it
  // did before it was drawn ahead of the answer.
  const [lockFailedFor, setLockFailedFor] = useState<string | null>(null);
  const { error: toastError } = useToast();
  useEffect(() => {
    if (!orderId) return;
    let cancelled = false;
    // The lock rides in the CAD read (`patternLock`, 2026-11-25). The effect
    // above asks for the same order in this same commit, so `readOrderCad`'s
    // in-flight sharing makes the two one GET, not a GET plus a queued action.
    // Always a FRESH answer — the remembered copy never decides the switch.
    void readOrderCad(orderId).then((r) => {
      if (cancelled) return;
      if (!r.ok || !r.patternLock) {
        setLockFailedFor(orderId);
        return;
      }
      setLock({ forOrder: orderId, locked: r.patternLock.locked, canEdit: r.canEdit });
    });
    return () => {
      cancelled = true;
    };
  }, [orderId]);
  const lockHere = lock && lock.forOrder === orderId ? lock : null;
  const flipLock = async (next: boolean) => {
    if (!orderId || !lockHere) return;
    setLockSaving(true);
    setLock({ ...lockHere, locked: next });
    const r = await setCadPatternLock(orderId, next);
    setLockSaving(false);
    if (!r.ok) {
      setLock({ ...lockHere, locked: !next });
      toastError(`The CAD lock was not saved — ${r.error}`);
    }
  };

  if (error) {
    return (
      <p role="alert" className="text-sm text-danger">
        {error}
      </p>
    );
  }
  if (!current) return <p className="text-sm text-muted-foreground">Loading the CAD…</p>;

  /* PATTERN LOCK SITS IN THE ORDER SHEET'S HEADER, TOP RIGHT (user 2026-10-22,
     design "Lock 2": "pattern lock mela vendam"). It decides whether Fabric BOM
     takes its figures from THIS sheet, so it is read beside the sheet rather
     than above the whole tab. Drawn at once and filled when the lock arrives
     (2026-10-22: it used to wait for `getCadPatternLock`, so a second after the
     tab opened it appeared and pushed the form down); the switch is disabled
     until then — never a guessed state, since a wrong "off" invites a click. */
  const lockControl =
    orderId && lockFailedFor !== orderId ? (
      // THE SWITCH AND ITS WORD, NOTHING UNDER IT (user 2026-10-22: "remove this
      // text" — the "Fabric BOM takes Roll Form …" line).
      <Toggle
        id="cad-pattern-lock"
        label="Pattern Lock"
        className="min-h-6"
        checked={lockHere?.locked ?? false}
        onChange={(v) => void flipLock(v)}
        disabled={!lockHere || !canEdit || !lockHere.canEdit || lockSaving}
      />
    ) : null;

  const onOrder = current.rows.filter((r) => r.on_order);
  const selected =
    onOrder.find((r) => r.key === selectedKey) ??
    onOrder.find((r) => cadNextStep(r.state) !== null) ??
    onOrder[0] ??
    null;

  return (
    <SeparateDocumentScope>
      {/* SectionBody like every other Order Entry section (raagam-screen-layout),
          so the tab's title, spacing and full-width body match Order Info. */}
      <SectionBody title="CAD">
        {/* ON TOP ONLY WHEN THERE IS NO ORDER SHEET TO HOLD IT. Its place is the
            Order Sheet's header (see `lockControl`); a style past its Send has
            no Order Sheet here, and the switch must still be reachable. */}
        {lockControl && !assignFormShown(selected, editable) && <div className="flex">{lockControl}</div>}
        {onOrder.length === 0 && (
          <p className="text-sm text-muted-foreground">
            This order has no styles yet — add them on Order Info ▸ Style(s), then assign each one&apos;s CAD.
          </p>
        )}
        {/* NO BANNER, NO STATUS LINE (user 2026-09-25: "no need the top located
            two first row"). The form's own title names the style and the step;
            the Fabric BOM editor explains its own refusal when it is opened. The
            Style picker appears only when there is a choice to make. */}
        {selected && onOrder.length > 1 && (
          <FieldRow>
            <Field label="Style" w="term" htmlFor="cad-style">
              <Select id="cad-style" value={selected.key} onChange={(e) => setSelectedKey(e.target.value)}>
                {onOrder.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.style_ref_no} — {CAD_STATE_META[r.state].label}
                  </option>
                ))}
              </Select>
            </Field>
          </FieldRow>
        )}
        {/* The corrections menu (edit / delete an assignment, undo a send, reopen
            a decision) sits at the right end of the form's title line — a
            corner, not a row. No eye: the user dropped it (2026-09-25); the
            version history stays on Orders ▸ CAD ▸ CAD Lifecycle. */}
        {selected && (
          <div className="relative">
            <div className="absolute right-0 top-0 z-10">
              <RowActions
                label={selected.style_ref_no}
                view={false}
                menu={cad.menuFor(selected)}
                isPending={cad.isPending}
              />
            </div>
            <OrderSheetAction.Provider value={lockControl}>
              <InlineStep
                key={`${selected.key}|${formNonce}`}
                row={selected}
                employees={current.employees}
                editable={editable}
                withOrderSave={withOrderSave}
                onDone={() => {
                  setFormNonce((n) => n + 1);
                  reload();
                }}
              />
            </OrderSheetAction.Provider>
          </div>
        )}
      </SectionBody>
      {cad.sheets}
    </SeparateDocumentScope>
  );
}

/**
 * The selected style's NEXT STEP, as a form in place (user 2026-09-25). The
 * same forms the CAD Lifecycle list opens as sheets — `inline` swaps the frame
 * only (cad-form-frame.tsx) — so the rules and actions are the list's exactly.
 */
/**
 * Does `InlineStep` show the Assign form — and with it the Order Sheet that holds
 * the Pattern Lock? Its first two branches, stated once so the tab's fallback
 * (the lock on top) and the form can never disagree.
 */
function assignFormShown(row: CadStyleRow | null, editable: boolean): boolean {
  if (!row || !editable) return false;
  const step = cadNextStep(row.state);
  const v = latestVersion(row.versions);
  return step === "allocate" || step === "reallocate" || (!!v && !v.dispatch);
}

function InlineStep({
  row,
  employees,
  editable,
  withOrderSave,
  onDone,
}: {
  row: CadStyleRow;
  employees: PatternMakerRow[];
  editable: boolean;
  withOrderSave: boolean;
  onDone: () => void;
}) {
  const step = cadNextStep(row.state);
  const v = latestVersion(row.versions);
  // ORDER ENTRY ASSIGNS, AND ONLY ASSIGNS (user 2026-09-25, screenshot 3076:
  // "no more in order entry … just assign only"). The Pattern sheet, Send CAD
  // and CAD Approval are the CAD team's, on Orders ▸ CAD ▸ CAD Queue.
  const meta = CAD_STATE_META[row.state];
  const ps = v ? patternStatusMeta(v.pattern_status) : null;
  if (assignFormShown(row, editable) && (step === "allocate" || step === "reallocate")) {
    return (
      <AllocationSheet
        inline
        withOrderSave={withOrderSave}
        row={row}
        mode={step === "allocate" ? "new" : "reallocate"}
        employees={employees}
        onClose={onDone}
      />
    );
  }
  // ASSIGNED, NOT YET SENT: THE ASSIGN FORM STAYS, FILLED IN (user 2026-09-25,
  // screenshot 3078: "that first pattern assigning form will need [to] list
  // here"). Editable until the CAD is sent — that is also how an assignment is
  // corrected now that "Edit V1" left the menu. The status line above it says
  // where the pattern room has got to.
  if (assignFormShown(row, editable) && v) {
    return (
      <div className="space-y-2">
        {/* NO STATUS LINE ABOVE THE FORM (user 2026-10-01: "Assigned ·
            Pattern: Ready — remove this from CAD tab"). The filled-in form
            already says it is assigned; the pattern room's progress is the CAD
            Queue's to show. */}
        <AllocationSheet inline withOrderSave={withOrderSave} row={row} mode="edit" employees={employees} onClose={onDone} />
        {/* NO SEND CAD FORM HERE (user 2026-09-25, screenshot 3084: "Send CAD
            … no need, remove it from here"). It appeared under the assignment
            once the pattern was Ready (screenshot 3082). The Fabric BOM gate
            reads Pattern Ready since 0641, so nothing on this screen waits on
            a send. */}
      </div>
    );
  }
  // SENT, AWAITING THE BUYER: the merchandiser records the decision here.
  if (editable && v?.dispatch && step === "decide") {
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
        </div>
        <DecisionSheet inline withOrderSave={withOrderSave} row={row} onClose={onDone} />
      </div>
    );
  }
  // Sent (or read-only): say where the style stands.
  return (
    <DetailSection label="CAD Status">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">{row.style_ref_no}</span>
        <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
        {ps && !v?.dispatch && <StatusPill tone={ps.tone}>{`Pattern: ${ps.label}`}</StatusPill>}
      </div>
      {v && (
        <p className="text-sm text-muted-foreground">
          {v.pattern_maker_name ?? "Not assigned"} · target {fmtDate(v.target_date)}
          {v.decision?.decided_on ? ` · decided ${fmtDate(v.decision.decided_on)}` : ""}
        </p>
      )}
      {v && !v.decision?.decided_on && (
        <p className="text-sm text-muted-foreground">
          The pattern sheet is filled on Orders ▸ CAD ▸ CAD Queue; you are notified when it is Ready.
        </p>
      )}
    </DetailSection>
  );
}

/** A new order's style as a CAD row: on the order, nothing assigned, no history. */
function draftCadRow(d: DraftCadStyle, ref: string): CadStyleRow {
  return {
    key: `${NEW_ORDER_CAD}|${ref.toUpperCase()}`,
    garment_order_id: NEW_ORDER_CAD,
    order_code: null,
    re_no: null,
    sales_order_id: null,
    po_no: null,
    customer_id: null,
    customer_name: null,
    customer_review_days: null,
    delivery_date: null,
    style_ref_no: ref,
    style_description: d.style_description || null,
    layout_type: (d.layout_type as CadStyleRow["layout_type"]) ?? null,
    components: [],
    sizes: [],
    size_options: [],
    colours: [],
    on_order: true,
    versions: [],
    state: "not_allocated",
    created_at: null,
    created_by: null,
  };
}
