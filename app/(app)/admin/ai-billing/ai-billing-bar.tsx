"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Field, FieldRow } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { saveAiBillingSettings } from "@/lib/ai/billing-actions";
import type { AiBillingSettings } from "@/lib/ai/billing";

export type Period = { key: string; label: string; from: string; to: string };

/**
 * AI Billing's ONE ROW (user 2026-11-27: "multiple duplicate, make it clean and single row"):
 *
 *   Period ▾ · From · To · Feature ▾      Multiplier · Rate/1K · Save
 *
 * - Period replaces the four quick-range links: they and the dates said the same thing twice.
 *   Picking a period fills the dates; typing a date the presets don't match reads "Custom".
 * - Every filter applies on change — no Apply button. All of it lives in the URL.
 * - No By Feature / By Date tabs (user 2026-12-03): the Feature box and the dates already say it.
 * - The live USD rate is not here: it is shown once, in the Our Cost tile.
 */
export function AiBillingBar({
  from,
  to,
  feature,
  features,
  periods,
  settings,
}: {
  from: string;
  to: string;
  feature: string;
  features: { value: string; label: string }[];
  periods: Period[];
  settings: AiBillingSettings;
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, start] = useTransition();
  const [mult, setMult] = useState(String(settings.multiplier));
  const [price, setPrice] = useState(String(settings.price_per_1k));
  const dirty = mult.trim() !== String(settings.multiplier) || price.trim() !== String(settings.price_per_1k);
  useUnsavedGuard(dirty || isPending);

  const m = Number(mult);
  const p = Number(price);
  const valid = mult.trim() !== "" && Number.isFinite(m) && m >= 1 && m <= 100 && price.trim() !== "" && Number.isFinite(p) && p >= 0;
  const period = periods.find((x) => x.from === from && x.to === to)?.key ?? "custom";

  function go(next: Partial<{ from: string; to: string; feature: string }>) {
    const n = { from, to, feature, ...next };
    if (n.from > n.to) return; // a half-typed range waits for its other end
    const q = new URLSearchParams({ from: n.from, to: n.to });
    if (n.feature) q.set("feature", n.feature);
    router.push(`/admin/ai-billing?${q}`);
  }

  function save() {
    start(async () => {
      const res = await saveAiBillingSettings({ multiplier: m, price_per_1k: p });
      if (!res.ok) return toastError(res.error);
      success("AI billing saved");
      router.refresh();
    });
  }

  return (
    <form
      data-focus-scope
      // Rises beside the header's floated Back (globals.css "ONLY A TOOLBAR SHARES THE PAGE
      // HEADER'S LINE" opts in by this marker); flow-root keeps it clear of the float.
      data-beside-header=""
      className="flow-root rounded-lg border bg-card p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && valid) save();
      }}
    >
      {/* One row from 59.5rem (40.5 filters + 1 gap + 18 settings); below that the settings sit
          under the filters, flush left, and the divider goes. Definite widths because FieldRow
          is a size container and collapses to nothing inside a shrink-wrapping flex item. */}
      <div className="@container/bar">
        <div className="flex flex-col gap-3 @min-[59.5rem]/bar:flex-row @min-[59.5rem]/bar:items-end @min-[59.5rem]/bar:justify-between @min-[59.5rem]/bar:gap-4">
          <div className="w-[40.5rem] max-w-full">
            <FieldRow gap="tight">
              <Field label="Period" w="code">
                <Select
                  value={period}
                  onChange={(e) => {
                    const x = periods.find((p2) => p2.key === e.target.value);
                    if (x) go({ from: x.from, to: x.to });
                  }}
                >
                  {periods.map((x) => (
                    <option key={x.key} value={x.key}>
                      {x.label}
                    </option>
                  ))}
                  <option value="custom" disabled>
                    Custom
                  </option>
                </Select>
              </Field>
              <Field label="From" w="code">
                <Input type="date" value={from} max={to} onChange={(e) => e.target.value && go({ from: e.target.value })} />
              </Field>
              <Field label="To" w="code">
                <Input type="date" value={to} min={from} onChange={(e) => e.target.value && go({ to: e.target.value })} />
              </Field>
              <Field label="Feature" w="term">
                <Select value={feature} onChange={(e) => go({ feature: e.target.value })}>
                  <option value="">All features</option>
                  {features.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </FieldRow>
          </div>

          <div className="w-[18rem] max-w-full @min-[59.5rem]/bar:border-l @min-[59.5rem]/bar:pl-4">
            <FieldRow gap="tight">
              <Field label="Multiplier" required w="num">
                <Input type="number" min="1" max="100" step="any" value={mult} required onChange={(e) => setMult(e.target.value)} />
              </Field>
              <Field label="Rate per 1K (₹)" required w="range">
                <Input type="number" min="0" step="any" value={price} required onChange={(e) => setPrice(e.target.value)} />
              </Field>
              <Button type="submit" disabled={!dirty || !valid || isPending}>
                Save
              </Button>
            </FieldRow>
          </div>
        </div>
      </div>
    </form>
  );
}
