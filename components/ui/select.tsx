"use client";

import {
  Children,
  forwardRef,
  isValidElement,
  useEffect,
  useState,
  type ChangeEvent,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { cn } from "@/lib/utils";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { useLocked, useRequiredHold } from "@/components/ui/field";
import { holdEmpty } from "@/components/ui/input";
import { hint } from "@/lib/ui/placeholders";

/**
 * Drop-in replacement for a native <select> (same API: <option> children,
 * controlled `value`, `onChange` firing `e.target.value`). On a real mouse
 * (desktop) it renders a browsable, arrow-key-navigable listbox so a keystroke
 * OPENS and filters the list instead of instantly committing a value — the
 * legacy-ERP "list the data, arrow-key to pick" flow. On touch it keeps the
 * native OS picker (familiar spinner), and it stays native for SSR, `multiple`,
 * or uncontrolled selects so nothing regresses. See components/ui/combobox.tsx
 * for the shared list-navigation logic this adapts.
 */

const NATIVE_CLASS = cn(
  // px-2.5 matches Input/Combobox — this was once the lone px-2 control,
  // and the whole set moved px-3 -> px-2.5 on 2026-09-08. Keep it in step
  // with the other five; input.tsx names them.
  // @2xl/editor:h-8 — compact density; see the note in components/ui/input.tsx.
  "h-9 @2xl/editor:h-8 w-full rounded-md border border-border bg-surface px-2.5 text-base md:text-sm",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
  // THE HAND, NOT THE TEXT CARET. A `<select>` defaults to `cursor: default`
  // even though the whole control is one click target — so it looked inert
  // beside every button and link in the app, which do point (client
  // 2026-09-09). `disabled:` still wins, because it comes after.
  "cursor-pointer",
  "disabled:cursor-not-allowed disabled:opacity-50",
);

/** Flatten the text content of an <option>'s children into a label string. */
function optionLabel(children: ReactNode): string {
  if (children == null || children === false || children === true) return "";
  if (typeof children === "string" || typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map(optionLabel).join("");
  return "";
}

interface ParsedOptions {
  options: ComboboxOption[];
  placeholder?: string;
  /** true when an explicit empty-value ("") option exists → clearing is allowed. */
  hasEmpty: boolean;
  /** true when that empty option is an "All …" row — the list itself is the way back to it. */
  allRow: boolean;
}

/**
 * Turn <option> children into ComboboxOption[]. A leading blank-value option
 * (e.g. <option value="">All</option>) or a disabled first option becomes the
 * placeholder rather than a selectable row — mirroring how a native select
 * shows its blank first choice. Non-<option> nodes (falsy conditionals) skip.
 */
function parseOptions(children: ReactNode): ParsedOptions {
  const options: ComboboxOption[] = [];
  let placeholder: string | undefined;
  let hasEmpty = false;
  let allRow = false;

  // An <optgroup>'s options are options too — flattened in order. Skipping the
  // group dropped every option inside it on desktop (Time Off Setup's HOD
  // picker listed only "No HOD"), while touch, on the native <select>, showed them.
  const flat = Children.toArray(children).flatMap((c) =>
    isValidElement(c) && c.type === "optgroup"
      ? Children.toArray((c.props as { children?: ReactNode }).children)
      : [c],
  );
  for (const child of flat) {
    if (!isValidElement(child) || child.type !== "option") continue;
    const props = child.props as {
      value?: string | number;
      children?: ReactNode;
      disabled?: boolean;
      /** `<option data-person="staff:<id>">` — the row shows that person's photo (ComboboxOption.person). */
      "data-person"?: string;
    };
    const label = optionLabel(props.children);
    const value = props.value != null ? String(props.value) : label;

    if (value === "") {
      hasEmpty = true;
      // "ALL …" IS A CHOICE, NOT A PROMPT (user 2026-11-18, artifact "Blank
      // 'All' Filters", option A). A filter's `<option value="">All
      // departments</option>` used to become the placeholder, and placeholders
      // are hidden app-wide (lib/ui/placeholders.ts), so ~86 filters opened as
      // an empty box. It is now a real row: the closed box READS "All …" in
      // normal text, and it stays in the list as the way back from a pick.
      // Only the "All" wording is promoted; every other blank option is still
      // a placeholder, so the 2026-10-15 "no placeholder text" rule stands.
      if (ALL_LABEL.test(label)) {
        options.push({ value, label, disabled: props.disabled || undefined });
        allRow = true;
        continue;
      }
      // `label` IS KEPT WHEN IT IS EMPTY — `<option value="" />` is a
      // deliberately blank placeholder, and `|| undefined` used to erase that
      // distinction so the field fell through to "Select…" below. In a grid cell
      // the column header already names the field, so "Select…" is the same
      // sentence twice and truncates to "S…" (client, 2026-08-18). A caller that
      // wants the generic prompt simply omits the blank option.
      if (placeholder === undefined) placeholder = label;
      continue;
    }
    if (props.disabled && options.length === 0 && placeholder === undefined) {
      // A disabled non-blank first option is a prompt, not a real choice.
      placeholder = label || undefined;
      continue;
    }
    // CARRY `disabled` THROUGH. It used to be read only for the prompt case
    // above and dropped here, so `<option disabled>` anywhere else in the list
    // was honoured by the native <select> on touch and silently selectable on
    // desktop, where this parses into a Combobox — one list, two answers.
    options.push({ value, label, disabled: props.disabled || undefined, person: props["data-person"] });
  }

  return { options, placeholder, hasEmpty, allRow };
}

/** A blank option worded "All …" (All, All departments, All Status …). */
const ALL_LABEL = /^\s*all\b/i;

/** True on a real mouse/desktop (fine pointer + hover). Touch stays on native. */
function useEnhance(nativeOnly: boolean): boolean {
  const [enhance, setEnhance] = useState(false);
  useEffect(() => {
    if (nativeOnly) return;
    if (typeof window === "undefined" || !window.matchMedia) return;
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      setEnhance(true);
    }
  }, [nativeOnly]);
  return enhance && !nativeOnly;
}

export const Select = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement> & {
    /**
     * A DENSE GRID CELL — forwarded to `Combobox`, which shrinks the chevron and
     * the clear ✕ from 16px to 12px.
     *
     * The same flag `DataPicker` carries, and deliberately the same NAME: a
     * `<Select>` and a picker sit side by side in one grid row, so two rules for
     * one glyph would draw two different chevrons in adjacent cells.
     *
     * It is destructured out of the spread below rather than passed through —
     * `compact` is not a `<select>` attribute, and the touch/SSR branch renders a
     * real one, which would warn about an unknown DOM property.
     */
    compact?: boolean;
    /**
     * Classes for the CONTROL ONLY — height, text size, padding, border — the
     * same hook `MultiSelect` carries under the same name. `className` below
     * is deliberately sent to BOTH the wrapper and the input (see the note on
     * the `Combobox` call), so a `border` / `bg-*` / `pl-*` in it draws a
     * second box around the control and insets the input inside it. That is
     * exactly what the top bar's Location switcher did on 2026-09-16: its
     * `BAR_CONTROL` (`h-8 border … pl-2.5`) went through `className` and the
     * box rendered double-bordered and shifted beside the role preview, which
     * had had `inputClassName` since 09-15. Merged LAST, so a caller's `h-8`
     * wins over the base `h-9`. On the native branch there is one element, so
     * the two merge into it.
     */
    inputClassName?: string;
    /** Forwarded to `Combobox`: `false` = picked from the list, never typed into. */
    typeable?: boolean;
  }
>(({ className, inputClassName, children, compact, typeable, ...props }, ref) => {
  // Keep native for multi-select and uncontrolled (defaultValue) usage — the
  // listbox is single-select and controlled-only.
  const nativeOnly = Boolean(props.multiple) || props.value == null;
  const enhance = useEnhance(nativeOnly);
  // A locked record's choice cannot change (`LockScope`, field.tsx). A
  // `<select>` has no read-only state, so the lock disables it — both branches.
  const locked = useLocked();
  const disabled = props.disabled || locked;
  const hold = useRequiredHold(!disabled && holdEmpty(props.value), {
    required: props.required,
  });

  const native = (
    // `autoComplete="off"` for a different reason than input.tsx: a <select>
    // has no typing to remember, so there is no pop-up — but Chrome will fill
    // one from the saved address profile, which quietly rewrites a State or
    // Country the operator never touched. The enhanced (desktop) branch below
    // is a Combobox and carries its own `off`.
    <select
      ref={ref}
      autoComplete="off"
      // Mandatory and blank holds the cursor (see input.tsx). The enhanced
      // branch below is a Combobox and stamps its own — this is the touch / SSR
      // / multiple / uncontrolled branch.
      {...hold}
      className={cn(NATIVE_CLASS, className, inputClassName)}
      {...props}
      disabled={disabled}
    >
      {children}
    </select>
  );

  // SSR + touch + first client render all render `native` (no hydration mismatch);
  // desktop upgrades to the listbox after mount.
  if (!enhance) return native;

  const { options, placeholder, hasEmpty, allRow } = parseOptions(children);
  /**
   * Defensive: nothing PARSEABLE → fall back to the native element.
   *
   * `hasEmpty` is what separates "this is not really a select" from "this is a
   * select with nothing to choose yet", and conflating the two was visible in a
   * grid row (client, 2026-08-18): Fabric BOM's Style and Combo take their
   * options from the picked garment order, so before one is picked they hold
   * only the blank placeholder — `options.length === 0` — and fell through to a
   * native `<select>`. It drew Chrome's own arrow: darker, larger and a
   * different shape from the twelve-pixel chevron in every neighbouring cell.
   *
   * The control changed identity because its DATA was empty, which is the sort
   * of inconsistency nobody can diagnose by looking at the screen.
   *
   * A blank option is a deliberate declaration, so it is enough to know this is
   * a real select; the listbox renders it with an empty list, which says "no
   * choices here yet" rather than silently becoming another control. Only a
   * `<Select>` with no parseable `<option>` at all still falls back.
   */
  if (options.length === 0 && !hasEmpty) return native;

  const value = props.value != null ? String(props.value) : "";
  // Preserve a current value that isn't among the options (don't blank it).
  const opts =
    value && !options.some((o) => o.value === value)
      ? [...options, { value, label: value }]
      : options;

  return (
    <>
      <Combobox
        id={props.id}
        compact={compact}
        options={opts}
        value={value}
        onChange={(v) =>
          props.onChange?.({
            target: { value: v },
            currentTarget: { value: v },
            preventDefault() {},
            stopPropagation() {},
          } as unknown as ChangeEvent<HTMLSelectElement>)
        }
        // Only reached by a `<Select>` with NO empty `<option>` — otherwise
        // `parseOptions` above has already taken that option's own label as the
        // placeholder, and those labels were blanked app-wide on 2026-08-17
        // (209 of them: "— Select —", "Select…", "-- None --", a bare "—").
        // The `All …` ones deliberately survived: on a FILTER that is a real
        // choice, not an empty state. Same default as the picker and the
        // Combobox; see data-picker.tsx.
        placeholder={hint(placeholder) ?? ""}
        // An "All …" row is the reset, so no ✕ — it would sit on "All" itself.
        clearable={hasEmpty && !allRow}
        disabled={disabled}
        // Carry the mandatory declaration across the native → listbox swap, or a
        // `<Select required>` would hold on touch and not on a mouse.
        required={props.required}
        // Deliberately BOTH. On a native <select> — which this claims to be a
        // drop-in for, and which is what the touch/SSR branch above still
        // renders — `className` styles the control. The enhanced branch splits
        // that one element into a wrapper plus an input, so sending it to only
        // one of them makes the same `<Select className="h-8">` render
        // differently on desktop than on touch. The wrapper needs it for width
        // (the chevron and popup anchor to it); the input needs it for height,
        // text size and padding.
        //
        // The one thing a caller must therefore NOT pass HERE is `border` /
        // `bg-*` / `pl-*` — the control already draws those, and duplicating
        // them on the wrapper is what produced the double-boxed Location
        // switcher in the topbar, twice. Anything that must reach only the
        // control goes through `inputClassName` (its note above), merged last.
        className={className}
        inputClassName={cn(className, inputClassName)}
        openOnFocus={false}
        typeable={typeable}
      />
      {props.name ? <input type="hidden" name={props.name} value={value} /> : null}
    </>
  );
});
Select.displayName = "Select";
