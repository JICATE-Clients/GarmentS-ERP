"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createProcessOrder } from "@/lib/stores/process-actions";
import { PROCESS_TYPES } from "@/lib/stores/process-types";
import type { ProcessType } from "@/lib/stores/process-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { fmtFixed, fmtMoney } from "@/lib/format";
import { loadDyeingConfirmedRates, loadPlannedColours, loadProcessBudgetRate, loadProcessConfirmedRates } from "@/lib/process/rate-confirmation-actions";
import {
  SHADE_GROUPS,
  confirmedProcessRateFor,
  confirmedShadeRateFor,
  netOf,
  type ProcessConfirmedRate,
  type ShadeConfirmedRate,
  type ShadeGroup,
} from "@/lib/process/rate-confirmation-types";

type PickerItem = { id: string; code?: string | null; name: string };

type LineRow = {
  description: string;
  sent_qty: string;
  rate: string;
  item_id: string;
  uom_id: string;
  /** 0861 — dyeing: the RE's planned colour (Fabric BOM) this line is dyed to … */
  color_name: string;
  /** … and the shade group picked beside it, which finds the dyer's rate. */
  shade_group: ShadeGroup | "";
  /** 0862 — finishing: the operation (compacting, stentering …). */
  process_id: string;
  /** The RE's approved budget rate for that process; null = none, undefined = not read yet. */
  budget?: number | null;
  /** The rate came from the dyer's Colour-wise confirmation and was not typed over since. */
  rate_auto: boolean;
};

function emptyLine(): LineRow {
  return { description: "", sent_qty: "0", rate: "0", item_id: "", uom_id: "", color_name: "", shade_group: "", process_id: "", rate_auto: false };
}

export function NewProcessOrderForm({
  vendors,
  items,
  uoms,
  locations,
  salesOrders = [],
  processes = [],
}: {
  /** 0862 — the operations a finishing line can name (fabric processes, not knitting / dyeing). */
  processes?: { id: string; name: string; inactive: boolean }[];
  vendors: PickerItem[];
  items: PickerItem[];
  uoms: PickerItem[];
  locations: PickerItem[];
  /** Live orders (RE No) — the same list the PO form offers (0609). */
  salesOrders?: { id: string; order_number: string | null }[];
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);

  const [vendorId, setVendorId] = useState("");
  const [processType, setProcessType] = useState<ProcessType>("dyeing");
  const [locationId, setLocationId] = useState("");
  const [salesOrderId, setSalesOrderId] = useState("");
  const [orderDate, setOrderDate] = useState("");
  const [expectedDate, setExpectedDate] = useState("");
  /** The process's usual loss (dyeing ~3–8%) — a receipt past it is flagged (0786). */
  const [allowedLoss, setAllowedLoss] = useState("");
  /** 0863 — GST % on the job-work charge; Net Rate = rate × (1 + GST) is what meets the RE budget. */
  const [gstPct, setGstPct] = useState("5");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<LineRow[]>([emptyLine()]);
  /* COLOUR-WISE RATES (0860 / 0861, spec §5.2; user 2026-11-17): a dyeing line takes its COLOUR
     from the RE's plan (the current Fabric BOM's colours) and its SHADE GROUP picked beside it; the
     dyer's confirmed rate for that group fills the line's Rate (the BASIC rate; GST rides on the
     bill). A rate typed over it reads amber; a dyer with no rate for the group says so. */
  const [shadeRates, setShadeRates] = useState<ShadeConfirmedRate[]>([]);
  const [planned, setPlanned] = useState<string[]>([]);
  /* PROCESS-WISE RATES (0862, spec §6): a finishing line names its OPERATION; the processor's
     confirmed rate for it fills the Rate, and the RE's approved budget rate for that process sits
     beside it — red when the Net Rate (basic + GST) is above it. Shown, not enforced: a finishing
     order has no approval step yet. */
  const [procRates, setProcRates] = useState<ProcessConfirmedRate[]>([]);
  const procRateFor = (rates: ProcessConfirmedRate[], processId: string, re: string) => confirmedProcessRateFor(rates, processId || null, re || null);
  /** A line's budget figure, read again whenever its process, item or the order's RE changes. */
  function readBudget(idx: number, re: string, processId: string, itemId: string) {
    if (!re || !processId) {
      setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, budget: undefined } : l)));
      return;
    }
    startRates(async () => {
      const b = await loadProcessBudgetRate(re, processId, itemId || null);
      setLines((prev) => prev.map((l, i) => (i === idx && l.process_id === processId ? { ...l, budget: b } : l)));
    });
  }
  const [, startRates] = useTransition();
  const rateFor = (rates: ShadeConfirmedRate[], shade: ShadeGroup | "", re: string) => confirmedShadeRateFor(rates, shade || null, re || null);
  function loadPlanned(re: string) {
    if (!re) {
      setPlanned([]);
      return;
    }
    startRates(async () => setPlanned(await loadPlannedColours(re)));
  }
  /** Refill every line whose rate is still the card's (or untouched) from these rates. */
  function refill(rates: ShadeConfirmedRate[], re: string) {
    setLines((prev) =>
      prev.map((l) => {
        if (!l.shade_group || (!l.rate_auto && (parseFloat(l.rate) || 0) > 0)) return l;
        const r = rateFor(rates, l.shade_group, re);
        return r ? { ...l, rate: String(r.basic_rate), rate_auto: true } : l.rate_auto ? { ...l, rate: "0", rate_auto: false } : l;
      }),
    );
  }
  function loadRates(vendor: string, type: ProcessType, re: string) {
    if (vendor && type !== "dyeing" && type !== "knitting") {
      startRates(async () => {
        const rates = await loadProcessConfirmedRates(vendor);
        setProcRates(rates);
        setLines((prev) =>
          prev.map((l) => {
            if (!l.process_id || (!l.rate_auto && (parseFloat(l.rate) || 0) > 0)) return l;
            const r = procRateFor(rates, l.process_id, re);
            return r ? { ...l, rate: String(r.basic_rate), rate_auto: true } : l.rate_auto ? { ...l, rate: "0", rate_auto: false } : l;
          }),
        );
      });
      setShadeRates([]);
      return;
    }
    setProcRates([]);
    if (!vendor || type !== "dyeing") {
      setShadeRates([]);
      return;
    }
    startRates(async () => {
      const rates = await loadDyeingConfirmedRates(vendor);
      setShadeRates(rates);
      refill(rates, re);
    });
  }

  const dirty = !!(vendorId || lines.some((l) => l.description.trim()));
  useUnsavedGuard(open && (dirty || isPending));

  function reset() {
    setVendorId("");
    setProcessType("dyeing");
    setLocationId("");
    setSalesOrderId("");
    setOrderDate("");
    setExpectedDate("");
    setAllowedLoss("");
    setGstPct("5");
    setNotes("");
    setLines([emptyLine()]);
    setPlanned([]);
    setShadeRates([]);
    setProcRates([]);
    setOpen(false);
  }

  function updateLine(idx: number, key: keyof LineRow, val: string) {
    // Typing the rate makes it the operator's — a later refill leaves it alone.
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, [key]: val, ...(key === "rate" ? { rate_auto: false } : {}) } : l)));
  }
  function pickProcess(idx: number, processId: string) {
    const itemId = lines[idx]?.item_id ?? "";
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const r = procRateFor(procRates, processId, salesOrderId);
        const typedOver = !l.rate_auto && (parseFloat(l.rate) || 0) > 0;
        if (typedOver) return { ...l, process_id: processId, budget: undefined };
        return r
          ? { ...l, process_id: processId, rate: String(r.basic_rate), rate_auto: true, budget: undefined }
          : { ...l, process_id: processId, rate: l.rate_auto ? "0" : l.rate, rate_auto: false, budget: undefined };
      }),
    );
    readBudget(idx, salesOrderId, processId, itemId);
  }
  function pickShade(idx: number, shade: ShadeGroup | "") {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const r = rateFor(shadeRates, shade, salesOrderId);
        const typedOver = !l.rate_auto && (parseFloat(l.rate) || 0) > 0;
        if (typedOver) return { ...l, shade_group: shade };
        return r ? { ...l, shade_group: shade, rate: String(r.basic_rate), rate_auto: true } : { ...l, shade_group: shade, rate: l.rate_auto ? "0" : l.rate, rate_auto: false };
      }),
    );
  }

  function addLine() {
    setLines((prev) => [...prev, emptyLine()]);
  }

  function removeLine(idx: number) {
    setLines((prev) => prev.filter((_, i) => i !== idx));
  }

  function handleSubmit() {
    if (!vendorId) return;
    const validLines = lines
      .filter((l) => l.description.trim())
      .map((l, i) => ({
        description: l.description.trim(),
        sent_qty: parseFloat(l.sent_qty) || 0,
        rate: parseFloat(l.rate) || 0,
        item_id: l.item_id || null,
        uom_id: l.uom_id || null,
        color_name: processType === "dyeing" ? l.color_name || null : null,
        shade_group: processType === "dyeing" ? l.shade_group || null : null,
        process_id: processType !== "dyeing" && processType !== "knitting" ? l.process_id || null : null,
        sort_order: i,
      }));

    startTransition(async () => {
      const result = await createProcessOrder({
        vendor_id: vendorId,
        process_type: processType,
        location_id: locationId || null,
        sales_order_id: salesOrderId || null,
        order_date: orderDate || null,
        expected_date: expectedDate || null,
        allowed_loss_pct: allowedLoss.trim() === "" ? null : parseFloat(allowedLoss),
        gst_rate_pct: gstPct.trim() === "" ? null : parseFloat(gstPct),
        notes: notes.trim() || null,
        lines: validLines,
      });
      if (result.ok) {
        success("Process order created.");
        reset();
        router.push(`/stores/process-orders/${result.orderId}`);
      } else {
        toastError(result.error);
      }
    });
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>+ New Process Order</Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="New Process Order" size="lg">
        <div className="space-y-4 p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label>Processor (Vendor) *</Label>
              <Select
                value={vendorId}
                onChange={(e) => {
                  setVendorId(e.target.value);
                  loadRates(e.target.value, processType, salesOrderId);
                }}
              >
                <option value=""></option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>{v.name}</option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Process Type *</Label>
              <Select
                value={processType}
                onChange={(e) => {
                  setProcessType(e.target.value as ProcessType);
                  loadRates(vendorId, e.target.value as ProcessType, salesOrderId);
                }}
              >
                {PROCESS_TYPES.map((t) => (
                  <option key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Location</Label>
              <Select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                <option value=""></option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </Select>
            </div>
            <div>
              {/* 0609 — WHICH ORDER THIS JOB-WORK IS FOR. Optional, and the
                  same list the PO form offers. It is what lets Orders ▸ Fabric
                  T&A find this order's knitting and dyeing issues and receipts
                  (steps 8–11); without it the documents still work, they just
                  count toward no order. */}
              <Label>Order (RE No)</Label>
              <Select
                value={salesOrderId}
                onChange={(e) => {
                  setSalesOrderId(e.target.value);
                  // A "this order" rate wins for its own RE (0860); the colours are that RE's plan (0861).
                  refill(shadeRates, e.target.value);
                  loadPlanned(e.target.value);
                  // A finishing line's "this order" rate and its budget belong to the RE (0862).
                  loadRates(vendorId, processType, e.target.value);
                  lines.forEach((l, i) => (l.process_id ? readBudget(i, e.target.value, l.process_id, l.item_id) : undefined));
                }}
              >
                <option value=""></option>
                {salesOrders.map((o) => (
                  <option key={o.id} value={o.id}>{o.order_number ?? "(no RE No)"}</option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Order Date</Label>
              <Input type="date" value={orderDate} onChange={(e) => setOrderDate(e.target.value)} />
            </div>
            <div>
              <Label>Expected Date</Label>
              <Input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
            </div>
            <div>
              {/* 0863 — the order's GST: a line's Net Rate meets the RE budget; over it, Issue goes to the MD. */}
              <Label>GST %</Label>
              <Input type="number" min={0} max={28} step="any" inputMode="decimal" value={gstPct} onChange={(e) => setGstPct(e.target.value)} />
            </div>
            <div>
              <Label>Allowed Loss %</Label>
              <Input
                type="number"
                min={0}
                max={99}
                step="0.1"
                inputMode="decimal"
                value={allowedLoss}
                onChange={(e) => setAllowedLoss(e.target.value)}
              />
            </div>
          </div>

          <div>
            <Label>Notes</Label>
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          {/* Line items */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <Label>Line Items</Label>
              <Button size="sm" variant="outline" onClick={addLine}>+ Add Line</Button>
            </div>
            <div className="space-y-2">
              {lines.map((line, idx) => {
                const dyeing = processType === "dyeing";
                const shade = dyeing && line.shade_group ? line.shade_group : null;
                const conf = shade ? rateFor(shadeRates, shade, salesOrderId) : null;
                const colourOptions = line.color_name && !planned.includes(line.color_name) ? [...planned, line.color_name] : planned;
                const processWise = processType !== "dyeing" && processType !== "knitting";
                const pconf = processWise && line.process_id ? procRateFor(procRates, line.process_id, salesOrderId) : null;
                const poverridden = !!pconf && Math.abs((parseFloat(line.rate) || 0) - pconf.basic_rate) > 1e-6;
                // The order's GST — the figure the server compares with the budget (0863).
                const lineNet = netOf(parseFloat(line.rate) || 0, parseFloat(gstPct) || 0);
                const overBudget = processWise && line.budget != null && lineNet > line.budget + 1e-5;
                const overridden = !!conf && Math.abs((parseFloat(line.rate) || 0) - conf.basic_rate) > 1e-6;
                return (
                <div key={idx} className="grid grid-cols-12 gap-2 rounded border border-border p-2">
                  <div className={dyeing || processWise ? "col-span-12" : "col-span-4"}>
                    <Input placeholder="Description *" value={line.description} onChange={(e) => updateLine(idx, "description", e.target.value)} />
                  </div>
                  {dyeing ? (
                    <>
                      {/* THE PLANNED COLOUR (0861): the RE's Fabric BOM colours, not the whole master. */}
                      <div className="col-span-2">
                        <Select aria-label="Colour" value={line.color_name} disabled={!salesOrderId} onChange={(e) => updateLine(idx, "color_name", e.target.value)}>
                          <option value="">{salesOrderId ? (planned.length ? "Colour" : "No colour planned") : "Pick the RE first"}</option>
                          {colourOptions.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </Select>
                      </div>
                      {/* THE SHADE GROUP, PICKED HERE (user 2026-11-17) — it finds the dyer's rate. */}
                      <div className="col-span-2">
                        <Select aria-label="Shade group" value={line.shade_group} onChange={(e) => pickShade(idx, e.target.value as ShadeGroup | "")}>
                          <option value="">Shade group</option>
                          {SHADE_GROUPS.map((g) => (
                            <option key={g.value} value={g.value}>
                              {g.label}
                            </option>
                          ))}
                        </Select>
                      </div>
                    </>
                  ) : null}
                  {processWise ? (
                    /* THE OPERATION (0862): its Process-wise rate fills the line. Four columns — the
                       line's row is Process 4 · Item 2 · Qty 2 · Rate 2 · Amount 1 · ✕ 1. */
                    <div className="col-span-4">
                      <Select aria-label="Process" value={line.process_id} onChange={(e) => pickProcess(idx, e.target.value)}>
                        <option value="">Process</option>
                        {processes
                          .filter((p) => !p.inactive || p.id === line.process_id)
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.inactive ? `${p.name} (inactive)` : p.name}
                            </option>
                          ))}
                      </Select>
                    </div>
                  ) : null}
                  <div className="col-span-2">
                    <Select
                      value={line.item_id}
                      onChange={(e) => {
                        updateLine(idx, "item_id", e.target.value);
                        // The budget can be narrowed to the line's item (0862).
                        if (processWise && line.process_id) readBudget(idx, salesOrderId, line.process_id, e.target.value);
                      }}
                    >
                      <option value="">Item</option>
                      {items.map((i) => (
                        <option key={i.id} value={i.id}>{i.name}</option>
                      ))}
                    </Select>
                  </div>
                  <div className="col-span-2">
                    <Input type="number" min="0" step="0.001" placeholder="Qty" value={line.sent_qty} onChange={(e) => updateLine(idx, "sent_qty", e.target.value)} />
                  </div>
                  <div className="col-span-2">
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="Rate"
                      aria-label="Rate"
                      className={overridden || poverridden ? "font-semibold text-warning" : overBudget ? "font-semibold text-danger" : undefined}
                      value={line.rate}
                      onChange={(e) => updateLine(idx, "rate", e.target.value)}
                    />
                  </div>
                  <div className="col-span-1 flex items-center justify-center">
                    <span className="tabular-nums text-xs">{fmtMoney((parseFloat(line.sent_qty) || 0) * (parseFloat(line.rate) || 0))}</span>
                  </div>
                  <div className="col-span-1 flex items-center justify-center">
                    {lines.length > 1 && (
                      <Button size="sm" variant="ghost" className="text-danger" onClick={() => removeLine(idx)}>X</Button>
                    )}
                  </div>
                  {processWise && line.process_id ? (
                    <p className={`col-span-12 text-xs ${overBudget ? "text-danger" : poverridden || !pconf ? "text-warning" : "text-muted-foreground"}`}>
                      {[
                        !vendorId
                          ? "Pick the processor to fill the confirmed rate"
                          : pconf
                            ? `Confirmed ₹${fmtFixed(pconf.basic_rate, 2)}/kg + ${fmtFixed(pconf.gst_rate_pct, 0)}% GST (${pconf.code ?? "rate card"})${poverridden ? " — overridden" : ""}`
                            : "This processor has no confirmed rate for this process — type the rate",
                        !salesOrderId
                          ? null
                          : line.budget === undefined
                            ? null
                            : /* A MESSAGE, NEVER THE BUDGET FIGURE (client 2026-11-21). */
                            line.budget === null
                              ? "No approved budget — Issue goes to the MD"
                              : overBudget
                                ? "More than budget — Issue goes to the MD"
                                : (parseFloat(line.rate) || 0) > 0
                                  ? "Within budget"
                                  : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  ) : null}
                  {shade ? (
                    <p className={`col-span-12 text-xs ${overridden ? "text-warning" : conf ? "text-muted-foreground" : "text-warning"}`}>
                      {!vendorId
                        ? "Pick the dyer to fill the confirmed rate"
                        : conf
                          ? `Confirmed ₹${fmtFixed(conf.basic_rate, 2)}/kg + ${fmtFixed(conf.gst_rate_pct, 0)}% GST (${conf.code ?? "rate card"})${overridden ? " — overridden" : ""}`
                          : "This dyer has no confirmed rate for this shade group — type the rate"}
                    </p>
                  ) : null}
                </div>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={reset}>Cancel</Button>
            <Button disabled={isPending || !vendorId} onClick={handleSubmit}>
              {isPending ? "Creating..." : "Create Process Order"}
            </Button>
          </div>
        </div>
      </Sheet>
    </>
  );
}
