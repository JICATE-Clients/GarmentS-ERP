"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Field } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { DuplicateError } from "@/components/ui/duplicate-error";
import { useToast } from "@/components/ui/toast";
import { DataPicker, type ManageConfig, type PickerRow } from "@/components/ui/data-picker";
import { createDyeShade } from "@/lib/masters/dye-shade-actions";
import type { DyeShadeOption } from "@/lib/masters/dye-shade-types";
import { dupFieldProps, useDuplicateName } from "@/lib/masters/use-duplicate-check";
import { SHADE_GROUPS, SHADE_LABEL, type ShadeGroup } from "@/lib/process/rate-confirmation-types";

/**
 * Picker over the Shade master (`dye_shades`, 0874) for a dyeing line's Shade No — an adapter
 * over the ONE picker (`DataPicker`), the `BinPicker` shape.
 *
 * "+ Add Shade" OPENS A FORM (user D1, 2026-11-19, and the app's picker-add rule): Shade No,
 * Shade Group and Colour, with its own Save — nothing is created from text typed into the
 * search. The new shade is handed back through `onCreated`, so every other line offers it at
 * once, and picked on this line. The buyer is set on the Shade master; a quick add leaves it blank.
 */
export function ShadePicker({
  shades,
  value,
  onChange,
  onCreated,
  canCreate = false,
  colour = "",
  invalid = false,
}: {
  shades: DyeShadeOption[];
  value: string;
  onChange: (shade: DyeShadeOption | null) => void;
  onCreated: (shade: DyeShadeOption) => void;
  canCreate?: boolean;
  /** The line's Target Colour — the new shade's Colour starts from it. */
  colour?: string;
  invalid?: boolean;
}) {
  const { success, error: toastError } = useToast();
  const [isPending, start] = useTransition();
  const [formOpen, setFormOpen] = useState(false);
  const [shadeNo, setShadeNo] = useState("");
  const [group, setGroup] = useState<ShadeGroup | "">("");
  const [colourName, setColourName] = useState("");
  const commitRef = useRef<((id: string) => void) | null>(null);

  const rows: PickerRow[] = useMemo(
    // Disabled rows (AGENTS.md): DataPicker hides an inactive shade unless it is the value held.
    () =>
      shades.map((x) => ({
        id: x.id,
        label: x.shade_no,
        sublabel: [SHADE_LABEL[x.shade_group], x.color_name].filter(Boolean).join(" · "),
        inactive: !!x.inactive,
      })),
    [shades],
  );

  const dupError = useDuplicateName<DyeShadeOption>({
    table: "dye_shades",
    name: shadeNo,
    nameColumn: "shade_no",
    label: "Shade No",
    enabled: formOpen,
    rows: shades,
    rowId: (r) => r.id,
    rowValue: (r) => r.shade_no,
  });

  function openAdd(commit: (id: string) => void) {
    commitRef.current = commit;
    setShadeNo("");
    setGroup("");
    setColourName(colour);
    setFormOpen(true);
  }

  function save() {
    if (!shadeNo.trim() || !group || dupError) return;
    start(async () => {
      const res = await createDyeShade({ shade_no: shadeNo, shade_group: group, color_name: colourName.trim() || null, customer_id: null });
      if (!res.ok) return toastError(res.error);
      onCreated(res.shade);
      commitRef.current?.(res.id);
      success(`Shade ${res.shade.shade_no} added.`);
      setFormOpen(false);
    });
  }

  const manage: ManageConfig = {
    canCreate,
    canEdit: false,
    canDelete: false,
    // Unreachable — `onAddOverride` intercepts "+ Add" first (see BinPicker).
    onCreate: async () => ({ ok: false, error: "Use the Add Shade form." }),
    onUpdate: async () => ({ ok: false, error: "Change a shade on Master Data ▸ Materials ▸ Shades." }),
    onDelete: async () => ({ ok: false, error: "Remove a shade on Master Data ▸ Materials ▸ Shades." }),
    onCreated: () => {},
    onUpdated: () => {},
    onDeleted: () => {},
    draftOf: (row) => ({ code: "", name: row.label }),
  };

  return (
    <>
      <DataPicker
        label="Shade No"
        title="Shade"
        compact
        rows={rows}
        value={value || null}
        onChange={(id) => onChange(id ? (shades.find((x) => x.id === id) ?? null) : null)}
        invalid={invalid}
        emptyHint={canCreate ? "No shade yet — + Add Shade" : "No shade yet — add one on Master Data ▸ Materials ▸ Shades"}
        manage={manage}
        addLabel="+ Add Shade"
        onAddOverride={canCreate ? openAdd : undefined}
      />
      <Sheet
        open={formOpen}
        onClose={() => setFormOpen(false)}
        size="sm"
        alignToPane
        title="Add Shade"
        footer={
          <div data-focus-region="footer" className="flex items-center justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={isPending || !shadeNo.trim() || !group || !!dupError} onClick={save}>
              {isPending ? "Saving…" : "Save"}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Field label="Shade No" required htmlFor="sp-shade-no">
            <Input id="sp-shade-no" autoFocus value={shadeNo} {...dupFieldProps(dupError, "sp-shade-no")} onChange={(e) => setShadeNo(e.target.value)} />
            <DuplicateError error={dupError} id="sp-shade-no" />
          </Field>
          <Field label="Shade Group" required htmlFor="sp-shade-group">
            <Select id="sp-shade-group" required value={group} onChange={(e) => setGroup(e.target.value as ShadeGroup | "")}>
              <option value=""></option>
              {SHADE_GROUPS.map((g) => (
                <option key={g.value} value={g.value}>
                  {g.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Colour" htmlFor="sp-shade-colour">
            <Input id="sp-shade-colour" value={colourName} onChange={(e) => setColourName(e.target.value)} />
          </Field>
          <p className="text-xs text-muted-foreground">The group prices the dyeing line. Set the buyer, or change a shade, on Master Data ▸ Materials ▸ Shades.</p>
        </div>
      </Sheet>
    </>
  );
}
