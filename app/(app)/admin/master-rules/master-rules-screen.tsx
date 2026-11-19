"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldRow } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { saveAppRules } from "@/lib/admin/app-rules-actions";
import type { AppRules } from "@/lib/admin/app-rules";

/** Administration ▸ System ▸ Master Rules — app-wide limits an admin may tune (0881). */
export function MasterRulesScreen({ rules, canEdit }: { rules: AppRules; canEdit: boolean }) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, start] = useTransition();
  const [gain, setGain] = useState(String(rules.max_fabric_gain_pct));
  const dirty = gain.trim() !== String(rules.max_fabric_gain_pct);
  useUnsavedGuard(dirty || isPending);
  const v = Number(gain);
  const valid = gain.trim() !== "" && Number.isFinite(v) && v >= 0 && v <= 100;

  function save() {
    start(async () => {
      const res = await saveAppRules({ max_fabric_gain_pct: v });
      if (!res.ok) return toastError(res.error);
      success("Master rules saved");
      router.refresh();
    });
  }

  return (
    <form
      data-focus-scope
      className="max-w-[36rem] space-y-4 rounded-lg border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (canEdit && dirty && valid) save();
      }}
    >
      <h2 className="text-sm font-semibold">Knitting</h2>
      <FieldRow>
        <Field
          label="Max Allowed Fabric Gain %"
          required
          w="range"
          hint={valid ? `A 1,000 kg programme accepts up to ${Math.round(1000 * (1 + v / 100) * 1000) / 1000} kg` : "Between 0 and 100"}
        >
          <Input type="number" min="0" max="100" step="any" value={gain} readOnly={!canEdit} required onChange={(e) => setGain(e.target.value)} />
        </Field>
      </FieldRow>
      <p className="text-xs text-muted-foreground">
        Fabric Receipt refuses a weight above the programme plus this %, on each fabric line (each finish dia).
      </p>
      {canEdit ? (
        <div className="flex justify-end">
          <Button type="submit" disabled={!dirty || !valid || isPending}>
            Save
          </Button>
        </div>
      ) : null}
    </form>
  );
}
