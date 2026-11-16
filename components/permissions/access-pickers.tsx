"use client";

import { type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import { DropdownMenu, type DropdownItem } from "@/components/ui/dropdown-menu";

/** The "every unit, including ones added later" choice in a units list. */
export const ALL_UNITS = "__all_units__";

/**
 * THE TWO PICKERS EVERY PERSON IS SET UP WITH — roles and units — shared by
 * Users ▸ ✏️ (the person editor) and Users ▸ ✉ (the Invite sheet), so the
 * invite asks the same question the editor answers, the same way (user
 * 2026-11-13: "if we invite user should with role and unit and after also
 * allow the role edit").
 */

/** Role chips: ✕ takes one off, "+ Add role" picks one on. */
export function RoleChips({
  roles,
  value,
  onChange,
  readOnly = false,
}: {
  /** Kept for callers; the menu below needs no id of its own. */
  id?: string;
  roles: { id: string; name: string; description: string | null }[];
  value: string[];
  onChange: (next: string[]) => void;
  readOnly?: boolean;
}) {
  const nameOf = (rid: string) => roles.find((r) => r.id === rid)?.name ?? "Unknown role";

  /* "+ ADD ROLE" STAYS A BUTTON AND OPENS A MENU (user 2026-11-16: "if click
     that add roles its updates as dropdown — better UI concept for adding
     roles"). It used to TURN INTO a picker box, which then sat there blank —
     one job drawn as two controls. Now the button never changes; the roles
     open in a menu beside it, each with its description, a tick on the ones
     held, and a click adds or takes one off. The chips stay the only list of
     what they hold (spec 11-16: assigned roles only). */
  const items: DropdownItem[] = roles.map((r) => {
    const held = value.includes(r.id);
    return {
      label: r.name,
      hint: r.description ?? undefined,
      checked: held,
      onClick: () => onChange(held ? value.filter((x) => x !== r.id) : [...value, r.id]),
    };
  });

  return (
    <div className="flex flex-wrap items-center gap-2">
      {value.length === 0 && <span className="text-sm text-muted-foreground">No role yet</span>}
      {value.map((rid) => (
        <span key={rid} className="inline-flex h-8 items-center gap-1 rounded-control bg-info/10 pl-3 pr-1 text-sm font-medium text-info">
          {nameOf(rid)}
          {!readOnly && (
            <button
              type="button"
              aria-label={`Remove role ${nameOf(rid)}`}
              className="inline-flex size-6 items-center justify-center rounded-full hover:bg-info/20"
              onClick={() => onChange(value.filter((x) => x !== rid))}
            >
              <X className="size-3.5" aria-hidden />
            </button>
          )}
        </span>
      ))}
      {!readOnly && roles.length > 0 && (
        <DropdownMenu
          label="Add role"
          align="left"
          menuWidth={256}
          items={items}
          triggerClassName={buttonClasses({ variant: "outline", size: "sm", className: "gap-1" })}
          trigger={
            <>
              <Plus className="h-4 w-4" aria-hidden />
              Add role
            </>
          }
        />
      )}
    </div>
  );
}

/** Units as named tick-chips — named, not counted: "1 units selected" never said WHICH. */
export function UnitChips({
  locations,
  value,
  onChange,
  readOnly = false,
}: {
  locations: { id: string; name: string }[];
  /** Unit ids, or `[ALL_UNITS]`. */
  value: string[];
  onChange: (next: string[]) => void;
  readOnly?: boolean;
}) {
  const all = value.includes(ALL_UNITS);
  const ids = value.filter((u) => u !== ALL_UNITS);
  const none = !all && ids.length === 0;

  function toggle(uid: string) {
    if (uid === ALL_UNITS) return onChange(all ? [] : [ALL_UNITS]);
    // Ticking one unit while "All units" is on narrows to that unit.
    const base = all ? [] : ids;
    onChange(base.includes(uid) ? base.filter((u) => u !== uid) : [...base, uid]);
  }

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Units">
        {[{ id: ALL_UNITS, name: "All units" }, ...locations].map((l) => {
          const on = l.id === ALL_UNITS ? all : all || ids.includes(l.id);
          return (
            <label
              key={l.id}
              className={`inline-flex h-8 cursor-pointer items-center gap-2 rounded-control border px-3 text-sm ${
                on ? "border-primary bg-primary/10 font-medium text-primary" : "border-border text-foreground"
              } ${readOnly ? "pointer-events-none opacity-60" : ""}`}
            >
              <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={on} disabled={readOnly} onChange={() => toggle(l.id)} />
              {l.name}
            </label>
          );
        })}
        {/* A unit switched off since it was given stays listed, so a save never drops it silently. */}
        {ids
          .filter((uid) => !locations.some((l) => l.id === uid))
          .map((uid) => (
            <span key={uid} className="inline-flex h-8 items-center rounded-control border border-border px-3 text-sm text-muted-foreground">
              (inactive unit)
            </span>
          ))}
      </div>
      {/* Only the warning — the "units they may switch to in the top bar" hint
          was removed (user 2026-11-16: "this message no need"). */}
      {none && <p className="text-xs text-danger">Tick at least one — with no unit they see no data.</p>}
    </div>
  );
}

/** `[ALL_UNITS]` / ids → what `saveUserAccess` takes. */
export function unitsPayload(value: string[]): { all: boolean; ids: string[] } {
  const all = value.includes(ALL_UNITS);
  return { all, ids: all ? [] : value.filter((u) => u !== ALL_UNITS) };
}

/** One labelled line of an access form — label column left, content right. */
export function AccessRow({ label, required, children }: { label: string; required?: boolean; children: ReactNode }) {
  return (
    <div className="grid gap-2 px-4 py-3 sm:grid-cols-[8rem_1fr] sm:items-start">
      <dt className="pt-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
        {required && <span className="text-danger"> *</span>}
      </dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}
