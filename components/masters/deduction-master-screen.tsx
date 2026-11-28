"use client";

import {
  SimpleMasterScreen,
  type SimpleMasterDescriptor,
} from "@/components/masters/simple-master-screen";
import {
  createDeduction,
  updateDeduction,
  deleteDeduction,
} from "@/lib/masters/deduction-actions";
import { CALC_TYPES, type Deduction } from "@/lib/masters/deduction-types";
import { DEDUCTION_NAMES } from "@/lib/masters/name-vocabularies";

type Perms = { canCreate: boolean; canEdit: boolean; canDelete: boolean };

/**
 * Legacy "Deduction" master (HR): auto ID (entry_no) · Name · Sequence ·
 * Type (Fixed / Variable) · Base Head. The simpler sibling of Allowance.
 */
const descriptor: SimpleMasterDescriptor<Deduction> = {
  entityLabel: "Deduction",
  // Sheet, not inline row edit — the HR sub-module agreed on the Allowance
  // shape (client 2026-09-04). See `editor` in simple-master-screen.tsx.
  editor: "sheet",
  status: "active",
  fields: [
    { key: "name", label: "Name", required: true },
    { key: "sequence", label: "Seq", widthClass: "w-20" },
    {
      key: "calc_type",
      label: "Type",
      kind: "select",
      options: CALC_TYPES.map((t) => ({ value: t, label: t })),
      widthClass: "w-32",
    },
    { key: "base_head", label: "Base Head", kind: "checkbox" },
  ],
  extraColumns: [{ header: "ID", cell: (r) => r.entry_no }],
  // The same number the list column shows, at the head of the sheet — legacy
  // Deduction leads with it, and without it an operator editing row 4 has
  // nothing on screen saying which record they are in.
  autoId: { value: (r) => r.entry_no },
  fromRow: (r) => ({
    name: r.name,
    sequence: String(r.sequence),
    calc_type: r.calc_type ?? "",
    base_head: r.base_head,
  }),
  searchText: (r) => [String(r.entry_no), r.name, r.calc_type].filter(Boolean).join(" "),
  statusOf: (r) => (r.inactive ? "inactive" : "active"),
  // Offers near-matching names — the curated vocabulary above plus the
  // rows already in THIS master — while typing;
  // keyboard: down-arrow into the chips, Enter applies, Esc dismisses.
  spellSuggest: { seed: DEDUCTION_NAMES },
  dupCheck: { table: "deductions", fieldKey: "name", nameColumn: "name" },
  toPayload: (v, s) => ({
    name: String(v.name),
    sequence: Number(v.sequence) || 0,
    calc_type: String(v.calc_type) || null,
    base_head: !!v.base_head,
    inactive: !s.active,
  }),
  actions: { create: createDeduction, update: updateDeduction, remove: deleteDeduction },
};

/**
 * PAY SETUP'S DEDUCTION TAB HAS NO ID AND NO SEQ (user 2026-11-26: "id and sequence not
 * needed"). The save then leaves `sequence` out entirely, so an edited deduction keeps the
 * order it had and a new one takes the column default; Master Data ▸ HR is unchanged.
 */
const payDescriptor: SimpleMasterDescriptor<Deduction> = {
  ...descriptor,
  fields: descriptor.fields.filter((f) => f.key !== "sequence"),
  extraColumns: [],
  autoId: undefined,
  sheetStacked: true,
  searchText: (r) => [r.name, r.calc_type].filter(Boolean).join(" "),
  toPayload: (v, s) => ({
    name: String(v.name),
    calc_type: String(v.calc_type) || null,
    base_head: !!v.base_head,
    inactive: !s.active,
  }),
};

export function DeductionMasterScreen({
  rows,
  perms,
  paySetup,
}: {
  rows: Deduction[];
  perms: Perms;
  paySetup?: boolean;
}) {
  return <SimpleMasterScreen rows={rows} perms={perms} descriptor={paySetup ? payDescriptor : descriptor} noFilters={paySetup} />;
}
