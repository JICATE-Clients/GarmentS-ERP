"use client";

import { SimpleMasterScreen, type SimpleMasterDescriptor } from "@/components/masters/simple-master-screen";
import { createDyeShade, updateDyeShade, deleteDyeShade } from "@/lib/masters/dye-shade-actions";
import type { DyeShade } from "@/lib/masters/dye-shade-types";
import { SHADE_GROUPS, SHADE_LABEL, type ShadeGroup } from "@/lib/process/rate-confirmation-types";
import { FIELD_WIDTH } from "@/components/ui/field";

type Perms = { canCreate: boolean; canEdit: boolean; canDelete: boolean; canExport?: boolean };
type Opt = { value: string; label: string };

const GROUP_OPTIONS = SHADE_GROUPS.map((g) => ({ value: g.value, label: g.label }));

/**
 * Shade master (0874) — Master Data ▸ Materials ▸ Shades.
 *
 * Shade No (the lab-dip shade code) · Shade Group (one of Rate Confirmation's
 * five — what prices a dyeing line) · Colour · Buyer. Processing Delivery picks a
 * Shade No on each dyeing line and the group fills itself from here (user D1,
 * 2026-11-19), so the confirmed dyeing rate follows without a second choice.
 */
function descriptorFor(buyers: Opt[]): SimpleMasterDescriptor<DyeShade> {
  const buyerName = new Map(buyers.map((b) => [b.value, b.label]));
  return {
    entityLabel: "Shade",
    status: "active",
    blockEntity: "dye_shade",
    fields: [
      { key: "shade_no", label: "Shade No", required: true, widthClass: FIELD_WIDTH.code }, // 144px — a lab-dip code
      {
        key: "shade_group",
        label: "Shade Group",
        kind: "select",
        required: true,
        options: GROUP_OPTIONS,
        widthClass: FIELD_WIDTH.term, // 176px — "Dark / Extra Dark"
      },
      { key: "color_name", label: "Colour", widthClass: FIELD_WIDTH.term },
      // pick-once: exempt -- not a grid column; a buyer owns many shades
      { key: "customer_id", label: "Buyer", kind: "select", options: buyers, widthClass: FIELD_WIDTH.name },
    ],
    mobileTitleKey: "shade_no",
    fromRow: (r) => ({
      shade_no: r.shade_no,
      shade_group: r.shade_group,
      color_name: r.color_name ?? "",
      customer_id: r.customer_id ?? "",
    }),
    searchText: (r) =>
      [r.shade_no, SHADE_LABEL[r.shade_group], r.color_name, r.customer_id ? buyerName.get(r.customer_id) : null].filter(Boolean).join(" "),
    statusOf: (r) => (r.inactive ? "inactive" : "active"),
    extraFilters: [
      { key: "group", label: "Shade Group", options: GROUP_OPTIONS, predicate: (r, v) => r.shade_group === v },
    ],
    toPayload: (v, s) => ({
      shade_no: String(v.shade_no),
      shade_group: String(v.shade_group) as ShadeGroup,
      color_name: String(v.color_name ?? "") || null,
      customer_id: String(v.customer_id ?? "") || null,
      inactive: !s.active,
    }),
    // spell-suggest: exempt -- a Shade No is a code, not a name
    dupCheck: { table: "dye_shades", fieldKey: "shade_no", nameColumn: "shade_no", label: "Shade No" },
    actions: { create: createDyeShade, update: updateDyeShade, remove: deleteDyeShade },
  };
}

export function DyeShadeMasterScreen({ rows, buyers, perms }: { rows: DyeShade[]; buyers: Opt[]; perms: Perms }) {
  return <SimpleMasterScreen rows={rows} perms={perms} descriptor={descriptorFor(buyers)} />;
}
