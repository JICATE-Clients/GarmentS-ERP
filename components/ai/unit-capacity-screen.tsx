"use client";

import { SimpleMasterScreen, type SimpleMasterDescriptor } from "@/components/masters/simple-master-screen";
import { createUnitCapacity, deleteUnitCapacity, updateUnitCapacity } from "@/lib/ai/capacity/actions";
import type { UnitCapacityRow } from "@/lib/ai/capacity/types";
import { fmtDate } from "@/lib/format";

/**
 * Unit Capacity master (5000, GarmentS-only, overnight 2026-12-02): what each
 * production unit can sew in a day. Ask GarmentS reads Pieces / Day and Working
 * Days / Week (5007) for free capacity; the minutes are kept for reference.
 *
 * dup-check: exempt -- a dated master; a later effective date is how a revision is
 * entered, and the same unit + date twice is refused by the database's unique key.
 * spell-suggest: exempt -- no name field; every value is a number, a date or a unit pick.
 */

type Perms = { canCreate: boolean; canEdit: boolean; canDelete: boolean };
type Unit = { id: string; code: string | null; name: string; is_active: boolean };

const num = (v: string | boolean | undefined) => String(v ?? "").trim();
const fmtNum = (n: number | null | undefined) => (n == null ? "—" : Number(n).toLocaleString("en-IN"));

function descriptorFor(units: Unit[], rows: UnitCapacityRow[]): SimpleMasterDescriptor<UnitCapacityRow> {
  // "Disabled rows": a switched-off unit is not offered — unless a row already holds it.
  const held = new Set(rows.map((r) => r.location_id));
  const unitOptions = units
    .filter((u) => u.is_active || held.has(u.id))
    .map((u) => ({ value: u.id, label: u.code ? `${u.name} (${u.code})` : u.name }));
  const unitName = (id: string) => unitOptions.find((o) => o.value === id)?.label ?? "—";

  return {
    entityLabel: "Unit Capacity",
    editor: "sheet",
    status: "active",
    fields: [
      { key: "location_id", label: "Unit", kind: "select", required: true, options: unitOptions, optionLabel: unitName, widthClass: "w-56" },
      { key: "effective_from", label: "Effective From", required: true, placeholder: "DD/MM/YYYY", widthClass: "w-32" },
      { key: "machines", label: "Machines", required: true, widthClass: "w-24", initial: "0" },
      { key: "operators", label: "Operators", required: true, widthClass: "w-24", initial: "0" },
      { key: "shift_hours", label: "Shift Hours", required: true, widthClass: "w-24", initial: "8" },
      {
        key: "shifts_per_day",
        label: "Shifts / Day",
        kind: "select",
        required: true,
        options: [1, 2, 3].map((n) => ({ value: String(n), label: String(n) })),
        widthClass: "w-24",
        initial: "1",
      },
      { key: "efficiency_pct", label: "Efficiency %", required: true, widthClass: "w-24", initial: "60" },
      { key: "pieces_per_day", label: "Pieces / Day", required: true, widthClass: "w-28", initial: "0" },
      {
        key: "working_days_per_week",
        label: "Working Days / Week",
        kind: "select",
        required: true,
        options: [5, 6, 7].map((n) => ({ value: String(n), label: n === 5 ? "5 (Mon–Fri)" : n === 6 ? "6 (Mon–Sat)" : "7 (every day)" })),
        widthClass: "w-36",
        initial: "6",
      },
      { key: "notes", label: "Notes" },
    ],
    extraColumns: [
      { header: "Minutes / Day", cell: (r) => fmtNum(r.available_minutes_per_day) },
    ],
    fromRow: (r) => ({
      location_id: r.location_id,
      effective_from: fmtDate(r.effective_from),
      machines: String(r.machines),
      operators: String(r.operators),
      shift_hours: String(r.shift_hours),
      shifts_per_day: String(r.shifts_per_day),
      efficiency_pct: String(r.efficiency_pct),
      pieces_per_day: String(r.pieces_per_day),
      working_days_per_week: String(r.working_days_per_week),
      notes: r.notes ?? "",
    }),
    searchText: (r) => [unitName(r.location_id), r.effective_from, r.notes].filter(Boolean).join(" "),
    statusOf: (r) => (r.is_active ? "active" : "inactive"),
    toPayload: (v, s) => ({
      location_id: String(v.location_id),
      effective_from: String(v.effective_from),
      machines: num(v.machines),
      operators: num(v.operators),
      shift_hours: num(v.shift_hours),
      shifts_per_day: num(v.shifts_per_day),
      efficiency_pct: num(v.efficiency_pct),
      pieces_per_day: num(v.pieces_per_day),
      working_days_per_week: num(v.working_days_per_week),
      notes: String(v.notes ?? "") || null,
      is_active: s.active,
    }),
    actions: { create: createUnitCapacity, update: updateUnitCapacity, remove: deleteUnitCapacity },
  };
}

export function UnitCapacityScreen({ rows, units, perms }: { rows: UnitCapacityRow[]; units: Unit[]; perms: Perms }) {
  return <SimpleMasterScreen rows={rows} perms={perms} descriptor={descriptorFor(units, rows)} />;
}
