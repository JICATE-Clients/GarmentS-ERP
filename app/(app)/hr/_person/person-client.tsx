"use client";

import { PersonCell } from "@/components/ui/person-avatar";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { CalendarDays, Paperclip, UserRound as UserRoundIcon } from "lucide-react";
import { Sheet } from "@/components/ui/sheet";
import { Tabs } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { SubSheetFooter } from "@/components/orders/sub-sheet-footer";
import { useOpenIntent } from "@/lib/use-open-intent";
import { useTabResume } from "@/lib/workspace-tabs";
import { useCreateIntent } from "@/lib/use-create-intent";
import { usePathname, useRouter } from "next/navigation";
import {
  DISABILITY_TYPES,
  DISABILITY_LABELS,
  GUARDIAN_RELATIONS,
  BLOOD_GROUPS,
  MARITAL_STATUSES,
  PAY_FREQUENCIES,
  GENDERS,
  EMPLOYMENT_TYPES,
  STAFF_EMPLOYMENT_TYPES,
  isManagement,
  WEEK_DAYS,
  WORKER_TYPES,
  WORKER_TYPE_LABELS,
  type PersonInput,
  type PersonKind,
  type WorkerInput,
} from "@/lib/hr/types";
import type {
  StaffRow,
  WorkerRow,
  LocationOption,
} from "@/lib/hr/masters-service";
import {
  createStaff,
  updateStaff,
  deleteStaff,
  createWorker,
  updateWorker,
  updateMyProfile,
} from "@/lib/hr/masters-actions";
import { PersonPayPane, forgetPersonPay, prefetchPersonPay } from "../_completeness/person-pay-pane";
import type { PayDraft } from "../_completeness/completeness-sheet";
import { saveBankDetails, saveSalaryAllowances, saveSalaryRegistry } from "@/lib/hr/completeness-actions";
import { ALL_PERSON_SECTIONS, MANAGEMENT_PAGES, pageParts, type PersonSectionKey, type PersonSectionRow } from "./person-sections";

import { getPersonChildren } from "./person-children";
import { loadMyStaffChildren } from "@/lib/hr/my-profile-actions";
import { fmtMoney } from "@/lib/format";
import { DataTable } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { RowActions } from "@/components/ui/row-actions";
import { rowActionsColumn } from "@/components/ui/row-actions-column";
import type { Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { activeTone } from "@/lib/ui/status-tone";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Field, FieldGrid, type FieldSize } from "@/components/ui/field";
import { DetailSection } from "@/components/masters/detail-section";
import { SectionColumn, SectionGrid } from "@/components/masters/section-grid";
import {
  ChildGrid,
  type ChildGridColumn,
} from "@/components/masters/child-grid";
import { Toggle } from "@/components/ui/toggle";
import { PersonProfileAside } from "./person-profile-aside";
import { useCurrentLocationId } from "@/lib/auth/location-context";
import { PersonProfileView } from "./person-profile-view";
import { useToast } from "@/components/ui/toast";
import { DataIoToolbar } from "@/components/data-io/data-io-toolbar";
import { BulkDeleteBar } from "@/components/data-io/bulk-delete-bar";
import { TransferHistory, TransferSheet } from "./transfer-sheet";
import { IdProofUploads, NO_PENDING_PROOFS, uploadOtherDocument, uploadPendingIdProofs, type PendingIdProofs } from "./id-proof-uploads";
import { loadIdProofs, type IdProofState } from "@/lib/hr/lifecycle-actions";
import { useRowSelection } from "@/lib/data-io/use-row-selection";
import { useMasterFilter } from "@/lib/masters/use-master-filter";
// spell-suggest: exempt -- the ID No is an identifier, not a name
import {
  dupFieldProps,
  useDuplicateName,
} from "@/lib/masters/use-duplicate-check";
import { DuplicateError } from "@/components/ui/duplicate-error";
import { FilterBar } from "@/components/ui/filter-bar";
import { withCreatedColumns } from "@/components/ui/created-columns";
import {
  MasterFullScreen,
  type FullScreenSection,
  type MasterFullScreenHandle,
} from "@/components/masters/master-full-screen";
import { sectionValidity } from "@/lib/screens/validity";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { useRegisterWorkspaceTab } from "@/lib/workspace-tabs";
import { personSections } from "./person-sections";

/**
 * THE CHILD ROWS THE THREE GRID TABS HOLD.
 *
 * `key` is React's, never persisted — `ChildGrid` requires `{ key: string }`
 * and rows are re-keyed on every load, so it cannot be the database id.
 *
 * No `age` on a family member and no computed duration on an experience line:
 * both are arithmetic on dates already in the row, and a stored copy is wrong
 * the day after it is written (0536 states the same).
 */
type FamilyRow = {
  key: string;
  name: string;
  date_of_birth: string;
  stated_age: string;
  alive: boolean;
  relation: string;
  other_information: string;
  residing_with_employee: boolean;
};
/* ---- the three grids behind General's popups (0556) --------------------- */

/**
 * WHAT A BOX ACCEPTS, AS IT IS TYPED (user 2026-11-25: "I can type numbers in name fields
 * … letters fields need only letters, number fields only numbers"). A name keeps the
 * marks real names carry — space, "." (R. K. SHARMA), "'" (D'SOUZA) and "-" — and every
 * script's letters (\p{L}). A pasted value is cleaned the same way as a typed one.
 */
const onlyLetters = (v: string) => v.replace(/[^\p{L} .'-]/gu, "");
const onlyDigits = (v: string) => v.replace(/\D/g, "");
/** Digits and ONE decimal point (Class %: 78.5). */
const onlyDecimal = (v: string) => {
  const d = v.replace(/[^\d.]/g, "");
  const i = d.indexOf(".");
  return i < 0 ? d : d.slice(0, i + 1) + d.slice(i + 1).replace(/\./g, "");
};

/**
 * MM/YYYY, TYPED OR PICKED (user 2026-11-25: the browser's month box drew "---------, ----"
 * and its format cannot be changed from the page). Digits only, the slash puts itself in;
 * the calendar button opens the browser's month list behind it. A value saved by the
 * earlier month box ("2010-03") is shown as 03/2010 and saved that way on the next edit.
 */
function MonthYearInput({
  value,
  onChange,
  ariaLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  ariaLabel: string;
}) {
  const pickRef = useRef<HTMLInputElement>(null);
  const shown = /^\d{4}-\d{2}$/.test(value) ? `${value.slice(5)}/${value.slice(0, 4)}` : value;
  const mmyyyy = /^(\d{2})\/(\d{4})$/.exec(shown);
  return (
    <span className="relative flex w-full items-center">
      <Input
        // "tel": a digit keypad on a phone, without Input's numeric refusal of the "/".
        inputMode="tel"
        maxLength={7}
        className="pr-7"
        value={shown}
        onChange={(e) => {
          const d = e.target.value.replace(/\D/g, "").slice(0, 6);
          onChange(d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d);
        }}
        aria-label={ariaLabel}
      />
      {/* The format, drawn faint while the box is empty: the app hides placeholders
          (lib/ui/placeholders.ts), and "MM/YYYY" is the one hint this box needs. */}
      {!shown && (
        <span aria-hidden className="pointer-events-none absolute left-2.5 text-sm text-muted-foreground/70 md:left-0.5">
          MM/YYYY
        </span>
      )}
      <button
        type="button"
        tabIndex={-1}
        aria-label="Pick month and year"
        title="Pick month and year"
        className="absolute right-0 grid size-7 place-items-center text-muted-foreground hover:text-foreground"
        onClick={() => {
          try {
            pickRef.current?.showPicker();
          } catch {
            /* a browser without showPicker still has the typed box */
          }
        }}
      >
        <CalendarDays className="size-4" aria-hidden />
      </button>
      <input
        ref={pickRef}
        type="month"
        tabIndex={-1}
        aria-hidden
        autoComplete="off"
        className="pointer-events-none absolute right-0 bottom-0 size-0 opacity-0"
        value={mmyyyy ? `${mmyyyy[2]}-${mmyyyy[1]}` : ""}
        onChange={(e) => {
          const v = e.target.value;
          if (v) onChange(`${v.slice(5)}/${v.slice(0, 4)}`);
        }}
      />
    </span>
  );
}

/** The name a training row's certificate is filed under: "TRAINING - <type>". */
const trainingDocName = (r: { qualification: string }, i: number) =>
  `TRAINING - ${r.qualification.trim().toUpperCase() || `CERTIFICATE ${i + 1}`}`;

/**
 * DD/MM/YYYY, TYPED OR PICKED (user 2026-11-25, Family Members ▸ DOB): the browser's date
 * box draws its own locale's order and cannot be changed from the page. Digits only, the
 * slashes put themselves in; the calendar button opens the browser's picker. The value
 * handed back is still ISO (YYYY-MM-DD) — or "" until a whole, real date is typed — so
 * what is saved is unchanged.
 */
const isoToDmy = (iso: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "";
function dmyToIso(text: string): string {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (!m) return "";
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : "";
}
function DmyDateInput({
  value,
  onChange,
  ariaLabel,
}: {
  value: string;
  onChange: (iso: string) => void;
  ariaLabel: string;
}) {
  const pickRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(() => isoToDmy(value));
  // The value this box last handed up: a new value from OUTSIDE (another record opened)
  // replaces the text; the one it just sent (often "" mid-typing) does not.
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setText(isoToDmy(value));
  }
  const emit = (t: string) => {
    setText(t);
    const iso = dmyToIso(t);
    setSeen(iso);
    onChange(iso);
  };
  return (
    <span className="relative flex w-full items-center">
      <Input
        // "tel": a digit keypad on a phone, without Input's numeric refusal of the "/".
        inputMode="tel"
        maxLength={10}
        className="pr-7"
        value={text}
        onChange={(e) => {
          const d = e.target.value.replace(/\D/g, "").slice(0, 8);
          emit(d.length > 4 ? `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}` : d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d);
        }}
        aria-label={ariaLabel}
      />
      {!text && (
        <span aria-hidden className="pointer-events-none absolute left-2.5 text-sm text-muted-foreground/70 md:left-0.5">
          DD/MM/YYYY
        </span>
      )}
      <button
        type="button"
        tabIndex={-1}
        aria-label="Pick a date"
        title="Pick a date"
        className="absolute right-0 grid size-7 place-items-center text-muted-foreground hover:text-foreground"
        onClick={() => {
          try {
            pickRef.current?.showPicker();
          } catch {
            /* a browser without showPicker still has the typed box */
          }
        }}
      >
        <CalendarDays className="size-4" aria-hidden />
      </button>
      <input
        ref={pickRef}
        type="date"
        tabIndex={-1}
        aria-hidden
        autoComplete="off"
        className="pointer-events-none absolute right-0 bottom-0 size-0 opacity-0"
        value={dmyToIso(text)}
        onChange={(e) => {
          if (e.target.value) emit(isoToDmy(e.target.value));
        }}
      />
    </span>
  );
}

/** Family Members ▸ Relation, picked from a list (user 2026-11-25). */
const FAMILY_RELATIONS = [
  "FATHER",
  "MOTHER",
  "HUSBAND",
  "WIFE",
  "SON",
  "DAUGHTER",
  "BROTHER",
  "SISTER",
  "GRANDFATHER",
  "GRANDMOTHER",
  "FATHER-IN-LAW",
  "MOTHER-IN-LAW",
  "OTHER",
] as const;

/**
 * A NUMBERED LIST IN ONE TEXT COLUMN (user 2026-11-25: "achievements 1 2 3 … I can add
 * more", and the same for Extra Curricular Activities). Each item is one line of the
 * stored text, so no column changed and a value saved before this is simply item 1.
 * Blank items are dropped on Save (`cleanLines`).
 */
type LineRow = { key: string; text: string };
const cleanLines = (v: string | null | undefined) =>
  (v ?? "")
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean)
    .join("\n") || null;
function NumberedLines({
  label,
  addLabel,
  value,
  onChange,
  idPrefix,
}: {
  label: string;
  addLabel: string;
  value: string | null;
  onChange: (next: string | null) => void;
  idPrefix: string;
}) {
  const items = (value ?? "").split("\n");
  const rows: LineRow[] = items.map((text, i) => ({ key: `${idPrefix}-${i}`, text }));
  const put = (next: string[]) => onChange(next.join("\n") || null);
  const columns: ChildGridColumn<LineRow>[] = [
    {
      header: label,
      cell: (r, i) => (
        <Input
          uppercase
          value={r.text}
          onChange={(e) => {
            const next = [...items];
            next[i] = e.target.value.replace(/\n/g, " ");
            put(next);
          }}
          aria-label={`${label} ${i + 1}`}
        />
      ),
    },
  ];
  return (
    <div className="space-y-1.5">
      <h4 className="text-sm font-semibold">{label}</h4>
      <ChildGrid<LineRow>
        columns={columns}
        rows={rows}
        forceCards
        flatRows
        renderMobileRow={(row, i) => (
          <div className="flex items-center gap-3">
            <span
              aria-hidden
              className="flex h-9 w-4 shrink-0 items-center text-xs font-semibold tabular-nums text-muted-foreground"
            >
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">{columns[0].cell(row, i)}</div>
          </div>
        )}
        onAdd={() => put([...items, ""])}
        onRemove={(r) => put(items.filter((_, j) => `${idPrefix}-${j}` !== r.key))}
        addLabel={addLabel}
      />
    </div>
  );
}

/** Emergency Contact ▸ Relation: the family list, plus the two who are not family. */
const EMERGENCY_RELATIONS = [
  ...FAMILY_RELATIONS.filter((r) => r !== "OTHER"),
  "FRIEND",
  "NEIGHBOUR",
  "OTHER",
] as const;

type EducationRow = {
  key: string;
  type_of_training: string;
  institution: string;
  month_year_passed: string;
  class_marks: string;
  special_subjects: string;
};
const blankEducation = (key: string): EducationRow => ({
  key,
  type_of_training: "",
  institution: "",
  month_year_passed: "",
  class_marks: "",
  special_subjects: "",
});

type TechnicalRow = {
  key: string;
  qualification: string;
  institution: string;
  major_subject: string;
  class_pct: string;
  duration: string;
};
const blankTechnical = (key: string): TechnicalRow => ({
  key,
  qualification: "",
  institution: "",
  major_subject: "",
  class_pct: "",
  duration: "",
});

type LanguageRow = {
  key: string;
  language: string;
  can_speak: boolean;
  can_read: boolean;
  can_write: boolean;
};
/**
 * EVERY TICK STARTS FALSE. A seeded row is saved unless the save side drops it,
 * so a default of `true` here would turn its clause in the blank-row filter
 * into the constant `true` wearing the shape of evidence — the Material BOM
 * phantom-line bug AGENTS.md records.
 */
const blankLanguage = (key: string): LanguageRow => ({
  key,
  language: "",
  can_speak: false,
  can_read: false,
  can_write: false,
});

const blankFamily = (key: string): FamilyRow => ({
  key,
  name: "",
  date_of_birth: "",
  stated_age: "",
  // Presumed living: an unticked box on a new row would state the opposite by
  // accident, which is why the column defaults true as well.
  alive: true,
  relation: "",
  other_information: "",
  residing_with_employee: false,
});

/**
 * GUARDIAN AND MOTHER ARE FAMILY MEMBERS TOO (user 2026-11-26: "guardian name and mother
 * name in the identity … should be default present in the family members, it should fetch
 * like that"). Identity's Guardian (S/O · D/O → FATHER, W/O → HUSBAND, C/O → OTHER) and
 * Mother Name are kept as rows of Family Members:
 *  - a row already standing for that person (same relation, and blank or the name it held
 *    before this keystroke) is updated in place, so typing never stacks duplicates;
 *  - otherwise the untouched blank row is used, or a row is added;
 *  - a row of that relation holding a DIFFERENT name is the operator's own entry and is
 *    left alone — nothing typed by hand is overwritten;
 *  - clearing the Identity name leaves the row; removing a member is the operator's call.
 * Only the list on screen changes; it is saved with Family Members, as any row is.
 */
type IdentityKin = { guardian: string; guardianRel: string; mother: string };
const kinOf = (f: { guardian_name?: string | null; guardian_relation?: string | null; mother_name?: string | null }): IdentityKin => ({
  guardian: (f.guardian_name ?? "").trim(),
  guardianRel: f.guardian_relation === "W/O" ? "HUSBAND" : f.guardian_relation === "C/O" ? "OTHER" : "FATHER",
  mother: (f.mother_name ?? "").trim(),
});
const isBlankFamily = (r: FamilyRow) => !r.name.trim() && !r.relation && !r.date_of_birth && !r.stated_age && !r.other_information.trim();
function familyWithKin(rows: FamilyRow[], prev: IdentityKin | null, next: IdentityKin, mkKey: () => string): FamilyRow[] {
  const norm = (v: string) => v.trim().toUpperCase();
  let out = rows;
  const pairs: [string, string, string, string][] = [
    [prev?.guardianRel ?? next.guardianRel, prev?.guardian ?? "", next.guardianRel, next.guardian],
    ["MOTHER", prev?.mother ?? "", "MOTHER", next.mother],
  ];
  for (const [prevRel, prevName, rel, name] of pairs) {
    if (!name) continue;
    const i = out.findIndex(
      (r) =>
        (r.relation === rel || r.relation === prevRel) &&
        (!r.name.trim() || (!!prevName && norm(r.name) === norm(prevName)) || norm(r.name) === norm(name)),
    );
    if (i >= 0) {
      if (out[i].name === name && out[i].relation === rel) continue;
      out = out.map((r, j) => (j === i ? { ...r, name, relation: rel } : r));
    } else if (out.some((r) => r.relation === rel)) {
      continue;
    } else {
      const blank = out.findIndex(isBlankFamily);
      out =
        blank >= 0
          ? out.map((r, j) => (j === blank ? { ...r, name, relation: rel } : r))
          : [...out, { ...blankFamily(mkKey()), name, relation: rel }];
    }
  }
  // IDENTITY'S ROWS LEAD THE LIST (user 2026-11-26, screenshot 095333: "pulling it from the
  // identity should be here first") — Guardian, then Mother, then everyone else as they were.
  const lead = [
    next.guardian ? out.find((r) => r.relation === next.guardianRel && norm(r.name) === norm(next.guardian)) : undefined,
    next.mother ? out.find((r) => r.relation === "MOTHER" && norm(r.name) === norm(next.mother)) : undefined,
  ].filter((r): r is FamilyRow => !!r);
  if (lead.length === 0 || lead.every((r, i) => out[i] === r)) return out;
  return [...lead, ...out.filter((r) => !lead.includes(r))];
}

type ExperienceRow = {
  key: string;
  company_name: string;
  address: string;
  designation: string;
  exp_from: string;
  exp_to: string;
  duration: string;
  last_salary_drawn: string;
  reason_for_leaving: string;
  details: string;
};
const blankExperience = (key: string): ExperienceRow => ({
  key,
  company_name: "",
  address: "",
  designation: "",
  exp_from: "",
  exp_to: "",
  duration: "",
  last_salary_drawn: "",
  reason_for_leaving: "",
  details: "",
});

type InternalRefRow = {
  key: string;
  department_id: string;
  referee_id: string;
};
const blankInternalRef = (key: string): InternalRefRow => ({
  key,
  department_id: "",
  referee_id: "",
});

/**
 * One bank account (0535). A ROW, not columns: legacy's Banks grid takes
 * several, and a staff member can genuinely hold a salary account and a
 * savings account at once.
 */
type BankAccountRow = {
  key: string;
  bank_type: string;
  bank_id: string;
  /** HR's bank name (0947). Carried through untouched: this editor re-writes the account
   *  rows on every Save, and dropping it blanked the Bank picked on Bank Details. */
  hr_bank_id?: string | null;
  ac_type: string;
  ac_no: string;
  ifsc_code: string;
  branch: string;
};

/**
 * An external referee and an emergency contact (0547).
 *
 * These were TWO NUMBERED BLOCKS of fields until the client asked for lists
 * ("we cna add it for add external ref and add emergency contact like before").
 * Two was the legacy screen's limit, not the business's.
 *
 * The shapes differ by one field — `designation` against `relation` — which is
 * why they are two tables and two types rather than one with a `kind`
 * discriminator: an emergency contact is reached as a person, not in a
 * professional capacity.
 */
type ExternalRefRow = {
  key: string;
  name: string;
  designation: string;
  address1: string;
  address2: string;
  phone: string;
  mobile: string;
};
const blankExternalRef = (key: string): ExternalRefRow => ({
  key,
  name: "",
  designation: "",
  address1: "",
  address2: "",
  phone: "",
  mobile: "",
});

type EmergencyRow = {
  key: string;
  name: string;
  relation: string;
  address1: string;
  address2: string;
  phone: string;
  mobile: string;
};
const blankEmergency = (key: string): EmergencyRow => ({
  key,
  name: "",
  relation: "",
  address1: "",
  address2: "",
  phone: "",
  mobile: "",
});

/**
 * One spell on a shift (0554). Dated, because attendance and OT ask which
 * shift a person was on THAT DAY — a single field on Detail would only ever
 * know today.
 */
type ShiftRow = {
  key: string;
  shift_category_id: string;
  effective_from: string;
  effective_to: string;
  notes: string;
};
const blankShift = (key: string): ShiftRow => ({
  key,
  shift_category_id: "",
  // Today, because a new assignment almost always starts now — and the column
  // is NOT NULL, so a blank would be refused rather than defaulted.
  effective_from: new Date().toISOString().slice(0, 10),
  effective_to: "",
  notes: "",
});

type NominationRow = { key: string; nomination_for: string };
const blankNomination = (key: string): NominationRow => ({
  key,
  nomination_for: "",
});

/**
 * COMPLETED YEARS SINCE A DATE OF BIRTH, or null if there is none to work from.
 *
 * NOT STORED, ANYWHERE — 0534 and 0536 both leave `age` out on purpose: it is
 * arithmetic on a date already in the row, and a stored copy is wrong from the
 * day after it is written. Legacy shows Age beside DOB on both the staff member
 * and each family member, so this is used twice; one function rather than two
 * copies that could disagree about whether a birthday has passed.
 */
function ageFrom(dob: string | null | undefined): number | null {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(+d)) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  // The birthday has not come round yet this year.
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age -= 1;
  return age < 0 ? null : age;
}

/**
 * WHOLE MONTHS BETWEEN TWO DATES, as "3y 4m" — the legacy Duration column,
 * computed rather than stored.
 *
 * Returns null unless BOTH dates are present and ordered, which is why the
 * `duration` column survives: a candidate often gives "about 3 years" for a job
 * whose exact dates they no longer have, and the typed text is shown then.
 */
function monthsBetween(from: string, to: string): string | null {
  if (!from || !to) return null;
  const a = new Date(from);
  const b = new Date(to);
  if (Number.isNaN(+a) || Number.isNaN(+b) || b < a) return null;
  let months =
    (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
  if (b.getDate() < a.getDate()) months -= 1;
  if (months < 0) return null;
  const y = Math.floor(months / 12);
  const m = months % 12;
  return y ? `${y}y ${m}m` : `${m}m`;
}

/**
 * TOTAL EXPERIENCE, ADDED UP FROM THE COMPANIES (user 2026-11-25). The sum of every row's
 * From–To, as "6 YEARS 4 MONTHS". Null — so the box stays typeable — when there are no
 * rows, or when any row is missing its dates (an "about 3 years" job cannot be added up
 * exactly, and a total that silently skipped it would be wrong).
 */
function totalExperience(rows: ExperienceRow[]): string | null {
  const used = rows.filter(
    (r) => r.company_name.trim() || r.exp_from || r.exp_to || r.duration.trim(),
  );
  if (used.length === 0) return null;
  let months = 0;
  for (const r of used) {
    const a = new Date(r.exp_from);
    const b = new Date(r.exp_to);
    if (!r.exp_from || !r.exp_to || Number.isNaN(+a) || Number.isNaN(+b) || b < a) return null;
    let m = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
    if (b.getDate() < a.getDate()) m -= 1;
    months += Math.max(0, m);
  }
  const y = Math.floor(months / 12);
  const m = months % 12;
  const parts = [y ? `${y} YEAR${y === 1 ? "" : "S"}` : "", m || !y ? `${m} MONTH${m === 1 ? "" : "S"}` : ""];
  return parts.filter(Boolean).join(" ");
}

/** The display name of a picked master option, or null when nothing is picked. */
function nameOfOption(
  options: { id: string; name: string }[],
  id: string | null | undefined,
): string | null {
  if (!id) return null;
  return options.find((o) => o.id === id)?.name ?? null;
}

/** An option row from a master, carrying its disabled flag — see page.tsx. */
type MasterOption = { id: string; name: string; inactive: boolean };

/**
 * A BLANK STAFF RECORD, and every default matches the column default in 0534 —
 * so an untouched form saves the row Postgres would have created anyway.
 */
const PERSON_DEFAULTS: PersonInput = {
  name: "",
  biometric_id: null,
  designation_id: null,
  location_id: null,
  joined_date: null,
  is_active: true,

  guardian_relation: "S/O",
  guardian_name: null,
  mother_name: null,
  category_id: null,
  department_id: null,
  division_id: null,

  employment_type: "Permanent",
  card_no: null,
  pay_frequency: "Monthly",
  week_off: "Sunday",
  hostel_category_id: null,
  vehicle_no: null,
  manager_id: null,

  stat_gross: 0,
  stat_basic: 0,
  stat_da: 0,
  stat_hra: 0,
  act_gross: 0,
  act_basic: 0,
  act_da: 0,
  act_hra: 0,

  migrant_worker: false,
  international_worker: false,
  disability_type: null,
  disability_pct: 0,

  date_of_birth: null,
  stated_age: null,
  place_of_birth: null,
  date_of_probation: null,
  date_of_confirmation: null,
  date_of_leaving: null,
  has_cug: false,
  cug_number: null,

  pay_mode: "Bank",
  tds_applicable: false,
  police_station: null,
  pan_no: null,

  blocked: false,

  // General (0535)
  perm_address1: null,
  perm_address2: null,
  perm_address3: null,
  perm_city: null,
  perm_district: null,
  perm_state: null,
  perm_pin: null,
  perm_phone: null,

  corr_same_as_permanent: false,
  corr_address1: null,
  corr_address2: null,
  corr_address3: null,
  corr_city: null,
  corr_district: null,
  corr_state: null,
  corr_pin: null,
  corr_phone: null,

  email: null,
  qualification: null,
  blood_group: null,
  identification_mark_1: null,
  identification_mark_2: null,
  gender: null,
  marital_status: null,
  nationality: null,
  religion: null,
  driving_licence_no: null,
  driving_licence_valid_upto: null,
  aadhaar_no: null,
  general_flag: false,

  // Nomination (0536). `esi_applicable` / `pf_applicable` are absent because a
  // trigger derives them from these — see the note in `staffInput`.
  esi_status: "No",
  esi_no: null,
  esi_date_of_joining: null,
  esi_date_of_leaving: null,
  esi_dispensary: null,
  pf_status: "No",
  pf_no: null,
  pf_date_of_joining: null,
  pf_date_of_leaving: null,

  photo_url: null,

  /* Enclosure (0556) */
  passbook_no: null,
  ration_card_no: null,
  insurance_policy_no: null,
  passport_no: null,
  passport_valid_upto: null,
  election_card_no: null,
  uan_no: null,
  interview_date: null,

  /* "Details" (0556) — the three radios open on No, as legacy's do. */
  through_advertisement: false,
  through_voluntarily: false,
  through_knowledge: false,
  bus_no: null,
  physique_illness: null,
  occupation: null,
  no_of_children: null,
  dependants: null,
  earning_members: null,
  properties_owned: null,
  professional_membership: null,
  extra_curricular: null,
  achievement_details: null,
  disciplinary_actions: null,

  /* "Other Details" (0556) */
  mother_tongue: null,
  height_cm: null,
  weight_kg: null,
  eye_sight: null,
  house_type: null,
  id_submitted_dl: false,
  id_submitted_vote_id: false,
  id_submitted_ration: false,
  id_submitted_passport: false,
  id_submitted_tc: false,
  id_submitted_mark_sheet: false,
  id_submitted_aadhaar: false,
  id_submitted_pan: false,
  id_submitted_others: false,
  id_submitted_specify: null,
  prior_experience: null,
  handicap_details: null,
  has_passport: false,
  two_wheeler_licence: false,
  four_wheeler_licence: false,
  major_operation: false,
  operation_details: null,
  only_earning_member: false,
  willing_donate_blood: false,
  grade: null,
  employee_classification: null,
};

/**
 * A WORKER'S OWN FIELDS, on top of the shared record. Legacy's Worker Detail
 * adds four boxes to the ones Staff has: the rate Type, the contractor worked
 * under, the production department and a CTC per shift (0553).
 */
const WORKER_DEFAULTS: WorkerInput = {
  ...PERSON_DEFAULTS,
  worker_type: "shift",
  contractor_id: null,
  shift_wage_per_day: 0,
  hourly_wage: 0,
  piece_rate: 0,
  prod_dept_id: null,
  ctc_per_shift: 0,
};

/**
 * THE ID NO A NEW RECORD IS ABOUT TO GET — 01, 02, 03 (client 2026-09-11:
 * "the ID NO should be automatically fill like 01 02 like that for now").
 *
 * ## THE TRIGGER IS STILL THE AUTHORITY; THIS IS A PREVIEW
 *
 * STAFF: `code` is assigned by `hr_assign_person_code` on insert (0555) and the
 * form never sends it, so this computes what the box should SHOW, not what gets
 * stored. WORKERS (user 2026-11-11): the box is editable and its value IS saved,
 * so this is the suggested number, read over every unit's IDs (`takenCodes`).
 *
 * ## IT READS THE ROWS, NOT THE SEQUENCE, AND CAN THEREFORE DRIFT
 *
 * Deleting the last staff member leaves the sequence where it was, so the next
 * record previews 03 and saves as 04. That is the same trade Order Entry makes
 * with `previewNo`, and it is worth making: the rows are already on the client,
 * so this answers in the render that opens the editor rather than after a round
 * trip. The saved value replaces the preview, so the divergence lasts until
 * Save and never reaches the stored record.
 *
 * Codes that are not plain numbers are ignored rather than parsed — the two
 * tables carry `STF-0001` / `WRK-0001` rows from before 0555, and an import may
 * bring its own ID No, both of which `Number()` reads as NaN.
 */
function nextCodePreview(codes: (string | null)[]): string {
  const highest = codes.reduce((max, c) => {
    const n = Number((c ?? "").trim());
    return Number.isInteger(n) && n > max ? n : max;
  }, 0);
  // `padStart(2, "0")` only PADS — 99 is followed by 100, not by a wrap.
  return String(highest + 1).padStart(2, "0");
}

/** A row from either table, as the list renders it. */
export type PersonRow = StaffRow | WorkerRow;

/**
 * The handful of words that differ between the two screens. Everything else —
 * every section, every field, every grid — is shared, which is the whole point
 * of this component.
 */
const COPY = {
  staff: {
    entity: "Staff",
    // The workspace tab and the page header say the same thing, and "Staff" is
    // already plural — `${entity}s` would put "Staffs" on the tab.
    tab: "Staff",
    // The list branch draws its own PageHeader (the edit branch replaces it with
    // an identity band), so the wording lives here beside the rest of the copy
    // rather than in each route's `page.tsx`.
    pageTitle: "Staff",
    pageDescription: "Manage salaried staff members.",
    lower: "staff",
    ioKey: "staff",
    empty: "No staff yet.",
    payFrequency: "Salary Paid",
    gross: "Gross Salary",
  },
  /** People ▸ Management (user 2026-11-21): the owners' list — staff records whose
   *  Employment Type is Management, on a screen of their own. */
  management: {
    entity: "Management Staff",
    tab: "Management Staff",
    pageTitle: "Management Staff",
    pageDescription: "Owners and directors - basic details only, so they can sign in to the ERP.",
    lower: "management staff",
    ioKey: "staff",
    empty: "No management staff yet.",
    payFrequency: "Salary Paid",
    gross: "Gross Salary",
  },
  worker: {
    entity: "Worker",
    tab: "Workers",
    pageTitle: "Workers",
    pageDescription: "Manage shift workers and piece-rate workers.",
    lower: "worker",
    ioKey: "workers",
    empty: "No workers yet.",
    // Legacy calls the same column "Wages Paid" and "Gross Wages" on this
    // screen. The COLUMNS are `pay_frequency` and `act_gross` either way —
    // 0553 renamed them precisely so one schema could carry both labels.
    payFrequency: "Wages Paid",
    gross: "Gross Wages",
  },
} as const;

/**
 * THE PERSON RECORD EDITOR — staff and workers, one component.
 *
 * The client asked for a worker's record to be the staff record ("all other
 * things are exactly same from staff", 2026-09-09). A second copy of this file
 * would have been ~2,600 lines that drift apart on the first change to either —
 * and every change asked for over the last two days would have needed doing
 * twice.
 *
 * `kind` picks the four things that genuinely differ: the labels in `COPY`, the
 * extra Detail fields a worker carries, which list columns show, and which pair
 * of server actions the save calls.
 */
export default function PersonClient({
  kind,
  rows,
  takenCodes = [],
  locations,
  departments,
  divisions,
  categories,
  hostelCategories: _hostelCategories, // Facilities removed 2026-11-23; pages still pass it
  banks,
  designations,
  contractors = [],
  shiftCategories = [],
  canCreate = false,
  canExport = false,
  canDelete = false,
  selfRow,
  selfReturnHref,
  management = false,
  deptHeads = {},
}: {
  kind: PersonKind;
  rows: PersonRow[];
  /** Workers only — every worker's ID No in every unit (`listWorkerCodes`). */
  takenCodes?: string[];
  locations: LocationOption[];
  departments: MasterOption[];
  divisions: MasterOption[];
  categories: MasterOption[];
  hostelCategories: MasterOption[];
  banks: MasterOption[];
  designations: MasterOption[];
  /** Workers only — legacy's "Under Contractor". Empty for staff. */
  contractors?: MasterOption[];
  /** `config_lookups` kind 'shift_category' — the shifts a person may be on. */
  shiftCategories?: MasterOption[];
  canCreate?: boolean;
  canExport?: boolean;
  canDelete?: boolean;
  /**
   * MY PROFILE (user 2026-10-01): a regular staff member's OWN record. The
   * screen opens on its read-only page; Edit offers every section since
   * 2026-11-13 except the photo (lib/hr/self-profile.ts) and saves through
   * `updateMyProfile`, to the caller's own row only — no list, no New, no Delete.
   */
  selfRow?: PersonRow;
  /** Where Save / Cancel return on My Profile ▸ Edit (`/my-profile`), instead of
   *  showing the profile a second time inside the editor's own route. */
  selfReturnHref?: string;
  /** People ▸ Management: the list is the owners, and New starts as Management. */
  management?: boolean;
  /**
   * Staff only: department id → its HOD's staff id, from Time Off Setup ▸
   * Approval Flow. Picking a Department fills Manager with that HOD (user
   * 2026-11-14).
   */
  deptHeads?: Record<string, string>;
}) {
  const isWorker = kind === "worker";
  const copy = management ? COPY.management : COPY[kind];
  const DEFAULTS = (
    isWorker ? WORKER_DEFAULTS : PERSON_DEFAULTS
  ) as PersonInput;
  const router = useRouter();
  const pathname = usePathname();
  const { success, error: toastError } = useToast();
  const [isPending, startTransition] = useTransition();
  /** The open inner tab of each long page, keyed `<record>:<page>` so a new record
   *  opens on its first tab (user 2026-11-24, "the client does not like scrolling"). */
  const [partTab, setPartTab] = useState<Record<string, string>>({});
  const [showForm, setShowForm] = useState(false);
  /**
   * The record whose Details page is open, or null. A row opens its Details
   * first (the TeamHub-style read page, client 2026-09-15) and "Edit" hands
   * over to the editor below; a NEW record skips straight to the editor.
   */
  const [viewing, setViewing] = useState<PersonRow | null>(null);
  /**
   * THE LOCATION FIELD OPENS ON THE UNIT SELECTED AT THE TOP (client
   * 2026-09-16: "if the location at the top is HO, inside the staff location
   * also should show default HO").
   *
   * The column already did this on the SERVER — `staff.location_id` defaults
   * to `current_location()` and `withoutBlankLocation` leaves a null off the
   * insert so that default fires — but a default the database applies is one
   * the operator never sees, and a blank box on screen reads as "not chosen".
   * So the same value is pre-filled on the form from the session's own
   * `LocationProvider`, which is seeded from the same `profiles.current_location_id`
   * the trigger reads. Nothing about what gets SAVED changes; only that the
   * operator can now see it and change it before saving.
   */
  const currentLocationId = useCurrentLocationId();
  /** A new record's starting values: the defaults, with the unit filled in. */
  const freshForm = (): PersonInput => ({
    ...DEFAULTS,
    location_id: currentLocationId ?? DEFAULTS.location_id,
    // A new record on People ▸ Management IS an owner (cast: the staff schema widens the type).
    ...(management ? { employment_type: "Management" as PersonInput["employment_type"] } : {}),
  });
  const [editId, setEditId] = useState<string | null>(null);
  /* MANAGEMENT STAFF'S SALARY REGISTRY / BANK DETAILS PAGES (user 2026-11-28: "for only
     management staff bring them inside"). The forms hand every change up; the first one each
     reports is what it opened with, and a later one that differs is an edit — the record then
     reads "Unsaved changes" and its Save stores that page. Held here because the editor mounts
     only the open page: coming back to a page refills it from `payDraft`. */
  const [payDraft, setPayDraft] = useState<{ salary?: PayDraft; bank?: PayDraft }>({});
  const payBase = useRef<{ salary?: string; bank?: string }>({});
  const [payChanged, setPayChanged] = useState<{ salary?: boolean; bank?: boolean }>({});
  const takeDraft = useCallback((which: "salary" | "bank", d: PayDraft) => {
    setPayDraft((p) => ({ ...p, [which]: d }));
    const key = JSON.stringify(which === "salary" ? [d.salary, d.allowances] : [d.payMode, d.account]);
    if (payBase.current[which] === undefined) payBase.current[which] = key;
    const changed = key !== payBase.current[which];
    setPayChanged((c) => (!!c[which] === changed ? c : { ...c, [which]: changed }));
  }, []);
  const onSalaryDraft = useCallback((d: PayDraft) => takeDraft("salary", d), [takeDraft]);
  const onBankDraft = useCallback((d: PayDraft) => takeDraft("bank", d), [takeDraft]);
  const resetPay = useCallback(() => {
    setPayDraft({});
    payBase.current = {};
    setPayChanged({});
  }, []);
  // ID-proof copies chosen on a NEW record — uploaded once Save has created the person.
  const [pendingProofs, setPendingProofs] = useState<PendingIdProofs>(NO_PENDING_PROOFS);
  /**
   * IS AN AADHAAR COPY ON FILE (user 2026-11-25: "Aadhaar is mandatory")? Read for the
   * open record as soon as it opens — Save must know without the ID Documents page ever
   * having been visited — and again after every attach (`onLoaded`). Keyed by the record
   * it was read for, so a stale answer for the previous record is never used; until the
   * answer arrives, Save is not held on it.
   */
  /** District / State exist in the database (migration 0937) — the list reads `*`, so a
   *  row carries the key exactly when the column is there. No rows yet: assume they do. */
  const districtProbe = (selfRow ?? rows[0]) as object | undefined;
  const districtLive = !districtProbe || "perm_district" in districtProbe;
  const [aadhaarOnFile, setAadhaarOnFile] = useState<{ id: string; has: boolean } | null>(null);
  /** The named documents already on this person's file (Additional Documents and
   *  training certificates), so a training row can say its certificate is attached. */
  const [namedOnFile, setNamedOnFile] = useState<{ id: string; names: Set<string> } | null>(null);
  /**
   * A TRAINING ROW'S CERTIFICATE (user 2026-11-25: "for training we can add the
   * attachment"). Held here and uploaded once Save has stored the person, as a named
   * document "TRAINING - <type>". Keyed to the record it was picked on, so a file picked
   * on one person can never be saved against the next one opened.
   */
  const [trainingFiles, setTrainingFiles] = useState<{ owner: string; files: Record<string, File> }>({
    owner: "",
    files: {},
  });
  const trainingOwner = editId ?? "new";
  const heldTraining = useMemo(
    () => (trainingFiles.owner === trainingOwner ? trainingFiles.files : {}),
    [trainingFiles, trainingOwner],
  );
  useEffect(() => {
    if (!editId) return;
    let live = true;
    void loadIdProofs(`${kind}:${editId}`).then((st) => {
      if (live) setAadhaarOnFile({ id: editId, has: !!st.docs.AADHAAR });
    });
    return () => {
      live = false;
    };
  }, [editId, kind]);
  const onProofsLoaded = useCallback(
    (st: IdProofState) => {
      if (editId) setAadhaarOnFile({ id: editId, has: !!st.docs.AADHAAR });
      if (editId) setNamedOnFile({ id: editId, names: new Set(st.others.map((o) => o.doc_name)) });
    },
    [editId],
  );
  /** Unit transfer (user 2026-11-23): who is being moved, or null; bumped after a move. */
  const [transfer, setTransfer] = useState<{ id: string; name: string; locationId: string | null }[] | null>(null);
  const [transferKey, setTransferKey] = useState(0);
  /**
   * The record's ID No. Not part of `form`, which is the shape staff and
   * workers share: `staff.code` is assigned by a database trigger on insert
   * (`trg_staff_code`, 0013) and is never sent. A worker's is typed here and
   * joins the payload in `submit` (user 2026-11-11). `savedCode` is what the
   * dirty flag compares it with.
   */
  const [editCode, setEditCode] = useState<string | null>(null);
  const [savedCode, setSavedCode] = useState<string | null>(null);
  // Staff too since 2026-11-16 (user: "id automatically generating … i want that editable").
  const codeEditable = !selfRow;
  const codeDup = useDuplicateName({
    table: isWorker ? "workers" : "staff",
    name: editCode ?? "",
    nameColumn: "code",
    excludeId: editId ?? undefined,
    label: "ID No",
    enabled: showForm && codeEditable,
    // Every unit's IDs, minus the one this record already holds.
    rows: takenCodes.filter((c) => c !== savedCode),
    rowValue: (c) => c,
  });
  const [form, setForm] = useState<PersonInput>(DEFAULTS);
  const shellRef = useRef<MasterFullScreenHandle>(null);
  /** Below `xl`, where the profile column is hidden: the profile opens in a
   *  sheet from the icon in the mode line. */
  const [profileOpen, setProfileOpen] = useState(false);
  const [saved, setSaved] = useState<PersonInput>(DEFAULTS);
  const sel = useRowSelection();
  /* The list's search box + Status facet + the shared Created Date facet —
     the same hook every master list uses. Declared up here, above the
     editor's early returns: AGENTS.md "Hooks above every early return". */
  const {
    query,
    setQuery,
    filtered,
    filterValues,
    setFilter,
    activeCount,
    reset,
    dateFilter,
  } = useMasterFilter(rows, {
    searchKey: (r) =>
      [r.code, r.name, r.designation_name, r.location_name]
        .filter(Boolean)
        .join(" "),
    filters: {
      status: (r, v) =>
        v === "active" ? !!r.is_active : v === "inactive" ? !r.is_active : true,
    },
    initialFilters: { status: "" },
  });

  const set = (patch: Partial<PersonInput>) =>
    setForm((f) => ({ ...f, ...patch }));
  /** Guardian / Mother typed on Identity: the form, and their Family Members rows. */
  const setKin = (patch: Partial<PersonInput>) => {
    const prev = kinOf(form);
    const next = kinOf({ ...form, ...patch });
    set(patch);
    setFamily((xs) => familyWithKin(xs, prev, next, newKey));
  };

  /**
   * A REAL DIRTY FLAG, not "does the form hold values".
   *
   * On an existing record every field holds something, so a guess derived from
   * the values would read as dirty the moment the editor opened — which would
   * both mislabel the footer and, through `useUnsavedGuard` below, pin the
   * silent PWA auto-update off for as long as anyone sat on the screen.
   */
  const dirty = useMemo(
    () =>
      JSON.stringify(form) !== JSON.stringify(saved) || editCode !== savedCode ||
      Object.keys(heldTraining).length > 0 || // a picked certificate is unsaved work
      !!payChanged.salary || !!payChanged.bank, // Management's Salary Registry / Bank Details
    [form, saved, editCode, savedCode, heldTraining, payChanged],
  );

  /**
   * THE SCREEN DECLARES THIS ITSELF, and an overlay mount is exactly when it
   * must. `MasterFullScreen` calls `useModalGuard(open)` for an overlay, and
   * `confirmDiscard()` deliberately does not read that one — "an open overlay is
   * not the same thing as edited data" (`lib/reload-guard.ts`). Without this,
   * Escape discards a half-entered staff record silently.
   */
  useUnsavedGuard(showForm && (dirty || isPending));

  /**
   * THE WORKSPACE TAB, WITH THE SAME DIRTY FLAG THE RELOAD GUARD READS.
   *
   * The bar already gives every non-hub route a tab, titled from the pathname
   * — so this is not what makes HR appear there. What it adds is the two things
   * only the screen knows: its real name ("Staff", not a guess derived from
   * "/hr/staff"), and whether it is holding unsaved work.
   *
   * `dirty` is deliberately the SAME value passed to `useUnsavedGuard` above,
   * not a second flag: the tab's dot and the reload guard are two views onto
   * one fact, and computing them separately is how they come to disagree.
   */
  useRegisterWorkspaceTab({
    href: pathname,
    title: copy.tab,
    dirty: showForm && (dirty || isPending),
  });

  function openAdd() {
    const fresh = freshForm();
    setForm(fresh);
    setSaved(fresh);
    // The child lists are state of their own, so they have to be cleared here
    // as well — otherwise a new record opens holding the last one's family.
    setFamily([]);
    setExperience([]);
    setInternalRefs([]);
    setNominations([]);
    setBankAccounts([]);
    setExternalRefs([]);
    setEmergencyContacts([]);
    setShifts([]);
    setEducation([]);
    setTechnical([]);
    setLanguages([]);
    setEditId(null);
    resetPay();
    /* A new STAFF member's ID No starts EMPTY — the operator types it (user
       2026-11-16: "instead of leaving this field empty, fix it"). A worker's
       still opens on the suggested next number (user 2026-11-11). */
    const preview = isWorker ? nextCodePreview(takenCodes) : "";
    setEditCode(preview);
    setSavedCode(preview);
    setShowForm(true);
  }

  /**
   * BUILT BY WALKING `DEFAULTS`, NOT BY LISTING THE FIELDS.
   *
   * The hand-written version named eight; 0534 added forty-one more, and every
   * one would have silently reverted to its default the moment anyone edited a
   * record — a save that quietly blanks fields nobody touched. Reading the keys
   * off `DEFAULTS` means a new field is carried the moment it has a default,
   * which it must have anyway.
   *
   * The default is also the fallback for a column that is null on an OLD row:
   * the migration is additive, so rows created before it hold null where the
   * form expects a value.
   */
  function openEdit(s: PersonRow) {
    const row = s as unknown as Record<string, unknown>;
    const next = Object.fromEntries(
      (Object.keys(DEFAULTS) as (keyof PersonInput)[]).map((k) => [
        k,
        row[k] ?? DEFAULTS[k],
      ]),
    ) as PersonInput;
    setForm(next);
    setSaved(next);
    setEditId(s.id);
    setEditCode(s.code);
    setSavedCode(s.code);
    setShowForm(true);

    /**
     * THE CHILD LISTS ARE FETCHED WHEN THE RECORD OPENS, not carried on the
     * list query. `listStaff` returns every staff member; joining four
     * one-to-many relations onto it would make the list page load every family
     * member of every employee to render a table that shows none of them.
     *
     * The editor opens immediately and the grids fill a moment later — which is
     * right for a rail whose first section is Detail, not Family.
     */
    setChildrenLoading(true);
    (selfRow ? loadMyStaffChildren() : getPersonChildren(kind, s.id))
      .then((c) => {
        setFamily(
          c.family.map((r) => ({
            key: newKey(),
            name: r.name ?? "",
            date_of_birth: r.date_of_birth ?? "",
            stated_age: r.stated_age == null ? "" : String(r.stated_age),
            alive: r.alive,
            relation: r.relation ?? "",
            other_information: r.other_information ?? "",
            residing_with_employee: r.residing_with_employee,
          })),
        );
        // Guardian and Mother from Identity stand in Family Members (user 2026-11-26).
        setFamily((xs) => familyWithKin(xs, null, kinOf(next), newKey));
        setExperience(
          c.experience.map((r) => ({
            key: newKey(),
            company_name: r.company_name ?? "",
            address: r.address ?? "",
            designation: r.designation ?? "",
            exp_from: r.exp_from ?? "",
            exp_to: r.exp_to ?? "",
            duration: r.duration ?? "",
            last_salary_drawn:
              r.last_salary_drawn == null ? "" : String(r.last_salary_drawn),
            reason_for_leaving: r.reason_for_leaving ?? "",
            details: r.details ?? "",
          })),
        );
        setInternalRefs(
          c.internalRefs.map((r) => ({
            key: newKey(),
            department_id: r.department_id ?? "",
            referee_id: r.referee_id ?? "",
          })),
        );
        setNominations(
          c.nominations.map((r) => ({
            key: newKey(),
            nomination_for: r.nomination_for ?? "",
          })),
        );
        setBankAccounts(
          c.bankAccounts.map((r) => ({
            key: newKey(),
            bank_type: r.bank_type ?? "",
            bank_id: r.bank_id ?? "",
            hr_bank_id: (r as { hr_bank_id?: string | null }).hr_bank_id ?? null,
            ac_type: r.ac_type ?? "",
            ac_no: r.ac_no ?? "",
            ifsc_code: r.ifsc_code ?? "",
            branch: r.branch ?? "",
          })),
        );
        setExternalRefs(
          c.externalRefs.map((r) => ({
            key: newKey(),
            name: r.name ?? "",
            designation: r.designation ?? "",
            address1: r.address1 ?? "",
            address2: r.address2 ?? "",
            phone: r.phone ?? "",
            mobile: r.mobile ?? "",
          })),
        );
        setEmergencyContacts(
          c.emergencyContacts.map((r) => ({
            key: newKey(),
            name: r.name ?? "",
            relation: r.relation ?? "",
            address1: r.address1 ?? "",
            address2: r.address2 ?? "",
            phone: r.phone ?? "",
            mobile: r.mobile ?? "",
          })),
        );
        setShifts(
          c.shifts.map((r) => ({
            key: newKey(),
            shift_category_id: r.shift_category_id,
            effective_from: r.effective_from,
            effective_to: r.effective_to ?? "",
            notes: r.notes ?? "",
          })),
        );
        setEducation(
          c.education.map((r) => ({
            key: newKey(),
            type_of_training: (r.type_of_training as string) ?? "",
            institution: (r.institution as string) ?? "",
            month_year_passed: (r.month_year_passed as string) ?? "",
            class_marks: (r.class_marks as string) ?? "",
            special_subjects: (r.special_subjects as string) ?? "",
          })),
        );
        setTechnical(
          c.technical.map((r) => ({
            key: newKey(),
            qualification: (r.qualification as string) ?? "",
            institution: (r.institution as string) ?? "",
            major_subject: (r.major_subject as string) ?? "",
            class_pct: (r.class_pct as string) ?? "",
            duration: (r.duration as string) ?? "",
          })),
        );
        setLanguages(
          c.languages.map((r) => ({
            key: newKey(),
            language: (r.language as string) ?? "",
            can_speak: !!r.can_speak,
            can_read: !!r.can_read,
            can_write: !!r.can_write,
          })),
        );
      })
      .catch((e: unknown) =>
        toastError(e instanceof Error ? e.message : "Could not load details."),
      )
      .finally(() => setChildrenLoading(false));
  }

  function cancel() {
    if (selfReturnHref) return router.push(selfReturnHref);
    setShowForm(false);
    setEditId(null);
    setPendingProofs(NO_PENDING_PROOFS);
    resetPay();
  }

  function submit() {
    /* The child lists are REPLACED on save, so a save before they have loaded would write them
       back empty — family, bank accounts, nominees gone. Refuse until they are on screen
       (2026-11-13, when My Profile began saving every list). */
    if (childrenLoading) {
      toastError("Still loading the lists below - try Save again in a moment.");
      return;
    }
    const children = childPayload;
    /**
     * THE QUALIFICATION IS THE LAST COURSE IN THE GRID (user 2026-11-25: the "Qualification"
     * box and the grid's Course / Degree asked the same thing; the box went). Courses are
     * entered in order, so the last filled one is the highest. No course rows → the value
     * already stored is kept, never blanked.
     */
    const lastCourse = [...education].reverse().find((r) => r.type_of_training.trim());
    const totalExp = totalExperience(experience);
    const saveForm = {
      ...form,
      ...(lastCourse ? { qualification: lastCourse.type_of_training.trim().toUpperCase() } : {}),
      // Total Experience is the sum of the companies' dates whenever every row has them.
      ...(totalExp ? { prior_experience: totalExp } : {}),
      // Numbered lists: blank items dropped, one item per line.
      achievement_details: cleanLines(form.achievement_details),
      extra_curricular: cleanLines(form.extra_curricular),
    };
    const workerPayload = { ...(saveForm as WorkerInput), code: editCode };
    // Management has no Manager (2026-11-21) — drop one a Department pick filled in unseen.
    const staffPayload = { ...saveForm, code: editCode, ...(isManagement(form) ? { manager_id: null } : {}) };
    startTransition(async () => {
      /**
       * THE ONE PLACE THE TWO TABLES PART. `personInput` is the shared shape;
       * a worker's payload carries four more keys and goes to a different pair
       * of actions, each with its own Zod schema and its own permission check.
       */
      const result = selfRow
        ? await updateMyProfile(saveForm, children)
        : isWorker
        ? editId
          ? await updateWorker(editId, workerPayload, children)
          : await createWorker(workerPayload, children)
        : editId
          ? await updateStaff(editId, staffPayload, children)
          : await createStaff(staffPayload, children);
      if (result.ok) {
        // A new person's held ID-proof copies go up now that their folder exists.
        // Additional Documents alone count too (they were skipped when no ID card was held).
        if (
          !editId &&
          !selfRow &&
          "id" in result &&
          result.id &&
          (Object.keys(pendingProofs.files).length > 0 || pendingProofs.others.length > 0)
        ) {
          const errs = await uploadPendingIdProofs(`${kind}:${result.id}`, pendingProofs);
          if (errs.length > 0) toastError(`Saved, but some copies were not attached - ${errs.join("; ")}`);
        }
        // Management's Salary Registry / Bank Details — only a page that changed.
        const payId = editId ?? ("id" in result ? result.id : null);
        if (!selfRow && isManagement(form) && payId) {
          const errs: string[] = [];
          const sal = payChanged.salary ? payDraft.salary : undefined;
          if (sal) {
            const r1 = await saveSalaryRegistry(kind, payId, sal.salary);
            if (!r1.ok) errs.push(`Salary Registry: ${r1.error}`);
            else {
              const r2 = await saveSalaryAllowances(kind, payId, form.name, sal.allowances);
              if (!r2.ok) errs.push(`Allowances: ${r2.error}`);
            }
          }
          const bk = payChanged.bank ? payDraft.bank : undefined;
          if (bk) {
            const r3 = await saveBankDetails(kind, payId, { pay_mode: bk.payMode as PersonInput["pay_mode"] }, bk.account);
            if (!r3.ok) errs.push(`Bank Details: ${r3.error}`);
          }
          resetPay();
          forgetPersonPay(kind, payId);
          forgetPersonPay(kind, null);
          if (errs.length > 0) toastError(`Saved, but ${errs.join("; ")}`);
        }
        // Training certificates go up once the person exists (new) or straight away (edit).
        const savedId = editId ?? ("id" in result ? result.id : null);
        if (savedId) {
          const errs: string[] = [];
          for (const [i, r] of technical.entries()) {
            const file = heldTraining[r.key];
            if (!file) continue;
            const err = await uploadOtherDocument(`${kind}:${savedId}`, trainingDocName(r, i), file);
            if (err) errs.push(`${trainingDocName(r, i)}: ${err}`);
          }
          if (errs.length > 0) toastError(`Saved, but some certificates were not attached - ${errs.join("; ")}`);
          setTrainingFiles({ owner: "", files: {} });
        }
        success(selfRow ? "Profile updated." : `${copy.entity} ${editId ? "updated" : "created"}.`);
        cancel();
        router.refresh();
      } else {
        toastError(result.error);
      }
    });
  }

  function removeStaff(r: PersonRow) {
    startTransition(async () => {
      const result = await deleteStaff(r.id);
      if (!result.ok) {
        toastError(result.error);
        return;
      }
      success(
        result.inactive
          ? `${r.name} is used in ${result.usedBy ?? "other records"}, so it was made Inactive instead of deleted.`
          : `${r.name} deleted.`,
      );
      router.refresh();
    });
  }

  /**
   * THE CHILD ROWS. Held beside `form` rather than inside it because they are
   * separate tables — `staffInput` describes the `staff` row and nothing else,
   * and folding arrays into it would put them in the same payload the column
   * schema parses.
   *
   * `keySeq` is a monotonic counter for React keys only. It is a ref, not
   * state: bumping it must not re-render, and two rows added in one tick must
   * not collide on the same key.
   */
  const [family, setFamily] = useState<FamilyRow[]>([]);
  const [experience, setExperience] = useState<ExperienceRow[]>([]);
  const [internalRefs, setInternalRefs] = useState<InternalRefRow[]>([]);
  const [nominations, setNominations] = useState<NominationRow[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccountRow[]>([]);
  const [externalRefs, setExternalRefs] = useState<ExternalRefRow[]>([]);
  const [emergencyContacts, setEmergencyContacts] = useState<EmergencyRow[]>(
    [],
  );
  const [shifts, setShifts] = useState<ShiftRow[]>([]);
  const [education, setEducation] = useState<EducationRow[]>([]);
  const [technical, setTechnical] = useState<TechnicalRow[]>([]);
  const [languages, setLanguages] = useState<LanguageRow[]>([]);
  /** True while `getStaffChildren` is in flight — the grids are empty until then. */
  const [childrenLoading, setChildrenLoading] = useState(false);

  /**
   * WHAT WILL ACTUALLY BE SAVED, and the ONE answer both the save and the rail
   * dots read.
   *
   * A ROW IS DROPPED IF IT IS BLANK. `seedRow` opens every grid with one empty
   * line so the first entry costs no click — and an operator who never touches
   * Family Details would otherwise save an empty family member.
   *
   * A PLAIN CONST, NOT `useMemo`. It filters a handful of short arrays, and
   * the React Compiler memoizes it — a hand-written `useMemo` here made the
   * compiler skip optimising the whole component ("existing memoization could
   * not be preserved"), which costs more than it saved.
   *
   * THE DOTS READ IT TOO. `seedRow` calls the grid's
   * `onAdd` the moment a section mounts, so `family.length > 0` becomes true by
   * merely LOOKING at the tab — and the blank it counted is then filtered out
   * here and never saved. The dot claimed data the record did not have, on all
   * six grids. Deriving both from this list makes "the dot is on" and "a row
   * will be written" the same statement.
   */
  const childPayload = {
    family: family
      .filter(
        (r) => r.name.trim() || r.relation.trim() || r.other_information.trim(),
      )
      .map((r) => ({
        name: r.name.trim() || null,
        date_of_birth: r.date_of_birth || null,
        stated_age: r.stated_age === "" ? null : Number(r.stated_age),
        alive: r.alive,
        relation: r.relation.trim() || null,
        other_information: r.other_information.trim() || null,
        residing_with_employee: r.residing_with_employee,
      })),
    experience: experience
      .filter((r) => r.company_name.trim() || r.designation.trim())
      .map((r) => ({
        company_name: r.company_name.trim() || null,
        address: r.address.trim() || null,
        designation: r.designation.trim() || null,
        exp_from: r.exp_from || null,
        exp_to: r.exp_to || null,
        duration: r.duration.trim() || null,
        last_salary_drawn:
          r.last_salary_drawn === "" ? null : Number(r.last_salary_drawn),
        reason_for_leaving: r.reason_for_leaving.trim() || null,
        details: r.details.trim() || null,
      })),
    internalRefs: internalRefs
      .filter((r) => r.department_id || r.referee_id)
      .map((r) => ({
        department_id: r.department_id || null,
        referee_id: r.referee_id || null,
      })),
    nominations: nominations
      .filter((r) => r.nomination_for.trim())
      .map((r) => ({ nomination_for: r.nomination_for.trim() })),
    bankAccounts: bankAccounts
      .filter((r) => r.ac_no.trim() || r.bank_id || r.hr_bank_id || r.ifsc_code.trim())
      .map((r) => ({
        bank_type: r.bank_type.trim() || null,
        bank_id: r.bank_id || null,
        hr_bank_id: r.hr_bank_id || null,
        ac_type: r.ac_type.trim() || null,
        ac_no: r.ac_no.trim() || null,
        // Uppercased here as well as in Zod: the column's own regex is
        // case-sensitive and `lib/data-io` never reaches the schema.
        ifsc_code: r.ifsc_code.trim().toUpperCase() || null,
        branch: r.branch.trim() || null,
      })),
    externalRefs: externalRefs
      .filter((r) => r.name.trim())
      .map((r) => ({
        name: r.name.trim(),
        designation: r.designation.trim() || null,
        address1: r.address1.trim() || null,
        address2: r.address2.trim() || null,
        phone: r.phone.trim() || null,
        mobile: r.mobile.trim() || null,
      })),
    emergencyContacts: emergencyContacts
      .filter((r) => r.name.trim())
      .map((r) => ({
        name: r.name.trim(),
        relation: r.relation.trim() || null,
        address1: r.address1.trim() || null,
        address2: r.address2.trim() || null,
        phone: r.phone.trim() || null,
        mobile: r.mobile.trim() || null,
      })),
    // A spell with no shift chosen is not a spell — `shift_category_id` is
    // NOT NULL, so an unfilled seed row would be refused by the database
    // rather than dropped here.
    // Staff never renders the Shifts section, so this is always empty for them
    // anyway — stated rather than relied on, because `shifts` state outlives a
    // switch from a worker to a staff record and this payload also feeds the
    // rail's done-dots. What actually protects a stored staff spell is
    // `replacePersonChildren`, which skips the table entirely for staff.
    // A row with no subject is not a record — the blank-row filter tests only
    // what the operator has to type, never a default. `can_speak` and friends
    // are deliberately NOT in these tests: they start false, so including one
    // would make the clause constant.
    education: education
      .filter((r) => r.type_of_training.trim() || r.institution.trim())
      .map((r) => ({
        type_of_training: r.type_of_training.trim() || null,
        institution: r.institution.trim() || null,
        month_year_passed: r.month_year_passed.trim() || null,
        class_marks: r.class_marks.trim() || null,
        special_subjects: r.special_subjects.trim() || null,
      })),
    technical: technical
      .filter((r) => r.qualification.trim() || r.institution.trim())
      .map((r) => ({
        qualification: r.qualification.trim() || null,
        institution: r.institution.trim() || null,
        major_subject: r.major_subject.trim() || null,
        class_pct: r.class_pct.trim() || null,
        duration: r.duration.trim() || null,
      })),
    languages: languages
      .filter((r) => r.language.trim())
      .map((r) => ({
        language: r.language.trim(),
        can_speak: r.can_speak,
        can_read: r.can_read,
        can_write: r.can_write,
      })),
    shifts: (isWorker ? shifts : [])
      .filter((r) => r.shift_category_id && r.effective_from)
      .map((r) => ({
        shift_category_id: r.shift_category_id,
        effective_from: r.effective_from,
        effective_to: r.effective_to || null,
        notes: r.notes.trim() || null,
      })),
  };

  const keySeq = useRef(0);
  const newKey = () => `r${keySeq.current++}`;

  const setFamilyAt = (key: string, patch: Partial<FamilyRow>) =>
    setFamily((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const setExperienceAt = (key: string, patch: Partial<ExperienceRow>) =>
    setExperience((xs) =>
      xs.map((x) => (x.key === key ? { ...x, ...patch } : x)),
    );
  const setInternalRefAt = (key: string, patch: Partial<InternalRefRow>) =>
    setInternalRefs((xs) =>
      xs.map((x) => (x.key === key ? { ...x, ...patch } : x)),
    );
  const setNominationAt = (key: string, patch: Partial<NominationRow>) =>
    setNominations((xs) =>
      xs.map((x) => (x.key === key ? { ...x, ...patch } : x)),
    );
  const setExternalRefAt = (key: string, patch: Partial<ExternalRefRow>) =>
    setExternalRefs((xs) =>
      xs.map((x) => (x.key === key ? { ...x, ...patch } : x)),
    );
  const setEmergencyAt = (key: string, patch: Partial<EmergencyRow>) =>
    setEmergencyContacts((xs) =>
      xs.map((x) => (x.key === key ? { ...x, ...patch } : x)),
    );
  const setShiftAt = (key: string, patch: Partial<ShiftRow>) =>
    setShifts((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  /**
   * THE ONE ACCOUNT, or a blank standing in for it.
   *
   * `staff_bank_accounts` is a table and the state is an array, because that is
   * the shape 0535 created and the shape that survives the client changing
   * their mind. The screen shows the FIRST row: a record with no account yet
   * has an empty array, `account` falls back to a blank, and `childPayload`
   * drops it unless something was actually typed.
   */

  /**
   * ONE DECLARATION PER GRID — `ChildGrid` renders the header and every cell
   * from these, so a column cannot be added to one and forgotten in the other.
   *
   * `ariaLabel` on every switch is required, not optional: the column header
   * names it on screen but is not associated with the control
   * programmatically, so omitting it ships an unnamed checkbox.
   */
  /* ---- the three grids behind General's popups (0556) ------------------- */

  const setEducationAt = (key: string, patch: Partial<EducationRow>) =>
    setEducation((xs) =>
      xs.map((x) => (x.key === key ? { ...x, ...patch } : x)),
    );
  const setTechnicalAt = (key: string, patch: Partial<TechnicalRow>) =>
    setTechnical((xs) =>
      xs.map((x) => (x.key === key ? { ...x, ...patch } : x)),
    );
  const setLanguageAt = (key: string, patch: Partial<LanguageRow>) =>
    setLanguages((xs) =>
      xs.map((x) => (x.key === key ? { ...x, ...patch } : x)),
    );

  // THE TWO FIRST COLUMNS' NAMES WERE SWAPPED (user 2026-11-24: "education and technical
  // training fields swapped inside"): the schooling grid said "Type of Training" and the
  // training grid said "Qualification". Names only — the columns they write are unchanged
  // (education.type_of_training, technical.qualification).
  /**
   * ONE COURSE, TWO LINES (user 2026-11-25): Course / Degree · Month & Year of Passing ·
   * Class / Marks, then the Name of Institution on a whole line of its own — it is the long
   * one. Special Subjects is no longer asked (its column keeps whatever it held).
   * Month & Year is a month picker; a value typed before it was ("MAR 2010") is not a
   * month the picker can show, so it stays a text box until it is cleared — never hidden.
   */
  const educationColumns: ChildGridColumn<EducationRow>[] = [
    {
      header: "Course / Degree",
      cell: (r) => (
        <Input
          uppercase
          value={r.type_of_training}
          onChange={(e) =>
            setEducationAt(r.key, { type_of_training: e.target.value })
          }
          aria-label="Course or degree"
        />
      ),
    },
    {
      header: "Month & Year of Passing",
      width: "11rem",
      cell: (r) =>
        !r.month_year_passed || /^[\d/-]*$/.test(r.month_year_passed) ? (
          <MonthYearInput
            value={r.month_year_passed}
            onChange={(v) => setEducationAt(r.key, { month_year_passed: v })}
            ariaLabel="Month and year of passing"
          />
        ) : (
          <Input
            uppercase
            value={r.month_year_passed}
            onChange={(e) =>
              setEducationAt(r.key, { month_year_passed: e.target.value })
            }
            aria-label="Month and year of passing"
          />
        ),
    },
    {
      // MARKS %, NOT A CLASS (user 2026-11-25): a figure, so digits and one point only.
      header: "Marks %",
      width: "9rem",
      cell: (r) => (
        <Input
          inputMode="decimal"
          value={r.class_marks}
          onChange={(e) =>
            setEducationAt(r.key, { class_marks: onlyDecimal(e.target.value) })
          }
          aria-label="Marks percentage"
        />
      ),
    },
    {
      header: "Name of Institution",
      cell: (r) => (
        <Input
          uppercase
          value={r.institution}
          onChange={(e) =>
            setEducationAt(r.key, { institution: e.target.value })
          }
          aria-label="Name of institution"
        />
      ),
    },
  ];

  /**
   * TRAINING IS LAID OUT LIKE EDUCATION (user 2026-11-25): Type of Training · Duration ·
   * Marks % on the first line, the Institution on the second. Major Subject is no longer
   * asked (its column keeps whatever it held).
   */
  const technicalColumns: ChildGridColumn<TechnicalRow>[] = [
    {
      header: "Type of Training",
      cell: (r) => (
        <Input
          uppercase
          value={r.qualification}
          onChange={(e) =>
            setTechnicalAt(r.key, { qualification: e.target.value })
          }
          aria-label="Type of training"
        />
      ),
    },
    {
      header: "Duration",
      width: "9rem",
      cell: (r) => (
        <Input
          uppercase
          value={r.duration}
          onChange={(e) => setTechnicalAt(r.key, { duration: e.target.value })}
          aria-label="Duration"
        />
      ),
    },
    {
      header: "Marks %",
      width: "7rem",
      cell: (r) => (
        <Input
          inputMode="decimal"
          value={r.class_pct}
          onChange={(e) => setTechnicalAt(r.key, { class_pct: onlyDecimal(e.target.value) })}
          aria-label="Marks percentage"
        />
      ),
    },
    {
      header: "Name of Institution",
      cell: (r) => (
        <Input
          uppercase
          value={r.institution}
          onChange={(e) =>
            setTechnicalAt(r.key, { institution: e.target.value })
          }
          aria-label="Name of institution"
        />
      ),
    },
    {
      // pick-once: exempt -- a file per row, not a master value
      header: "Certificate",
      cell: (r, i) => {
        const held = heldTraining[r.key];
        const onFile = !!editId && namedOnFile?.id === editId && namedOnFile.names.has(trainingDocName(r, i));
        return (
          // "Attach file" WITH THE CLIP RIGHT AFTER IT, no underline (user 2026-11-25); the
          // words and the clip together open the file picker.
          <label
            title={held || onFile ? "Replace certificate" : "Attach certificate"}
            className="flex h-9 max-w-full min-w-0 cursor-pointer items-center gap-1.5 text-sm hover:text-primary"
          >
            <span
              className={cn(
                "min-w-0 truncate",
                held ? "text-foreground" : onFile ? "text-success" : "text-muted-foreground",
              )}
            >
              {held ? held.name : onFile ? "Attached" : "Attach file"}
            </span>
            <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <input
                type="file"
                accept="application/pdf,image/*"
                className="sr-only"
                tabIndex={-1}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  setTrainingFiles((t) => ({
                    owner: trainingOwner,
                    files: { ...(t.owner === trainingOwner ? t.files : {}), [r.key]: file },
                  }));
                }}
              />
          </label>
        );
      },
    },
  ];

  /**
   * LANGUAGE IS A COLUMN OF ITS OWN, which legacy does not have — its grid is
   * Speak / Read / Write with the tongue typed into the "Speak" cell. A row
   * that cannot say WHICH language it describes is not a record, so the name
   * is its own column and the three abilities are what they always were: ticks.
   */
  const languageColumns: ChildGridColumn<LanguageRow>[] = [
    {
      header: "Language",
      cell: (r) => (
        <Input
          uppercase
          value={r.language}
          onChange={(e) => setLanguageAt(r.key, { language: onlyLetters(e.target.value) })}
          aria-label="Language"
        />
      ),
    },
    {
      header: "Speak",
      width: "6rem",
      align: "center",
      cell: (r) => (
        <Toggle
          checked={r.can_speak}
          onChange={(v) => setLanguageAt(r.key, { can_speak: v })}
          ariaLabel="Can speak this language"
        />
      ),
    },
    {
      header: "Read",
      width: "6rem",
      align: "center",
      cell: (r) => (
        <Toggle
          checked={r.can_read}
          onChange={(v) => setLanguageAt(r.key, { can_read: v })}
          ariaLabel="Can read this language"
        />
      ),
    },
    {
      header: "Write",
      width: "6rem",
      align: "center",
      cell: (r) => (
        <Toggle
          checked={r.can_write}
          onChange={(v) => setLanguageAt(r.key, { can_write: v })}
          ariaLabel="Can write this language"
        />
      ),
    },
  ];

  const familyColumns: ChildGridColumn<FamilyRow>[] = [
    {
      header: "Name",
      cell: (r) => (
        <Input
          uppercase
          value={r.name}
          onChange={(e) => setFamilyAt(r.key, { name: onlyLetters(e.target.value) })}
          aria-label="Family member name"
        />
      ),
    },
    {
      header: "DOB",
      width: "10rem",
      cell: (r) => (
        <DmyDateInput
          value={r.date_of_birth}
          onChange={(iso) => setFamilyAt(r.key, { date_of_birth: iso })}
          ariaLabel="Date of birth"
        />
      ),
    },
    {
      // COMPUTED, NEVER STORED — see the note on `monthsBetween`. Read-only
      // text rather than a control, so it stays off the Tab path.
      header: "Age",
      width: "6rem",
      align: "right",
      // Same rule as the staff member's own Age: computed from DOB when there
      // is one, typed into `stated_age` when there is not.
      cell: (r) => {
        const age = ageFrom(r.date_of_birth);
        return age === null ? (
          <Input
            type="number"
            min={0}
            max={120}
            value={r.stated_age}
            onChange={(e) => setFamilyAt(r.key, { stated_age: e.target.value })}
            aria-label="Age"
            className="text-center"
          />
        ) : (
          // On the same line as the boxes beside it (user 2026-11-25, screenshot 121252):
          // the bare number floated above the DOB line with nothing under it.
          <span className="flex h-9 w-full items-center justify-center border-b border-border text-sm tabular-nums">
            {age}
          </span>
        );
      },
    },
    {
      header: "Alive",
      // A FIXED WIDTH, NOT `auto`. `auto` is this prop's CARD-mode
      // spelling for "hug"; in the TABLE branch it lands on
      // `<th style={{width:"auto"}}>`, which is the CSS default — so the
      // column absorbed the table's leftover width and left a band of
      // empty space beside a 40px switch (client 2026-09-09).
      width: "5rem",
      align: "center",
      cell: (r) => (
        <Toggle
          checked={r.alive}
          onChange={(v) => setFamilyAt(r.key, { alive: v })}
          ariaLabel="Is this family member living"
        />
      ),
    },
    {
      header: "Relation",
      width: "10rem",
      // pick-once: exempt -- two sons or two daughters are normal; relation repeats across rows
      cell: (r) => (
        // A LIST, NOT TYPING (user 2026-11-25: "keep the relations drop down, they can
        // select"). A relation typed before the list existed stays offered on its row.
        <Select
          aria-label="Relation"
          typeable={false}
          value={r.relation}
          onChange={(e) => setFamilyAt(r.key, { relation: e.target.value })}
        >
          <option value="" />
          {r.relation && !(FAMILY_RELATIONS as readonly string[]).includes(r.relation) && (
            <option value={r.relation}>{r.relation}</option>
          )}
          {FAMILY_RELATIONS.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </Select>
      ),
    },
    {
      header: "Residing With Employee",
      // A FIXED WIDTH, NOT `auto`. `auto` is this prop's CARD-mode
      // spelling for "hug"; in the TABLE branch it lands on
      // `<th style={{width:"auto"}}>`, which is the CSS default — so the
      // column absorbed the table's leftover width and left a band of
      // empty space beside a 40px switch (client 2026-09-09).
      width: "8rem",
      align: "center",
      cell: (r) => (
        <Toggle
          checked={r.residing_with_employee}
          onChange={(v) => setFamilyAt(r.key, { residing_with_employee: v })}
          ariaLabel="Resides with the employee"
        />
      ),
    },
    {
      header: "Other Information",
      cell: (r) => (
        <Input
          uppercase
          value={r.other_information}
          onChange={(e) =>
            setFamilyAt(r.key, { other_information: e.target.value })
          }
          aria-label="Other information"
        />
      ),
    },
  ];

  const experienceColumns: ChildGridColumn<ExperienceRow>[] = [
    {
      header: "Company Name",
      cell: (r) => (
        <Input
          uppercase
          value={r.company_name}
          onChange={(e) =>
            setExperienceAt(r.key, { company_name: e.target.value })
          }
          aria-label="Company name"
        />
      ),
    },
    {
      header: "Address",
      cell: (r) => (
        <Input
          uppercase
          value={r.address}
          onChange={(e) => setExperienceAt(r.key, { address: e.target.value })}
          aria-label="Company address"
        />
      ),
    },
    {
      header: "Designation",
      width: "10rem",
      cell: (r) => (
        <Input
          uppercase
          value={r.designation}
          onChange={(e) =>
            setExperienceAt(r.key, { designation: onlyLetters(e.target.value) })
          }
          aria-label="Designation held"
        />
      ),
    },
    {
      header: "From",
      width: "9.5rem",
      cell: (r) => (
        <Input
          type="date"
          value={r.exp_from}
          onChange={(e) => setExperienceAt(r.key, { exp_from: e.target.value })}
          aria-label="Experience from"
        />
      ),
    },
    {
      header: "To",
      width: "9.5rem",
      cell: (r) => (
        <Input
          type="date"
          value={r.exp_to}
          onChange={(e) => setExperienceAt(r.key, { exp_to: e.target.value })}
          aria-label="Experience to"
        />
      ),
    },
    {
      /**
       * TYPED, UNLESS BOTH DATES ARE THERE — then the arithmetic wins and the
       * cell goes read-only. That is why the column survives at all: a
       * candidate often gives "about 3 years" for a job whose exact dates they
       * no longer have, and this is where that goes.
       */
      header: "Duration",
      width: "8rem",
      cell: (r) => {
        const computed = monthsBetween(r.exp_from, r.exp_to);
        return computed ? (
          <span className="text-sm text-muted-foreground">{computed}</span>
        ) : (
          <Input
            uppercase
            value={r.duration}
            onChange={(e) =>
              setExperienceAt(r.key, { duration: e.target.value })
            }
            aria-label="Duration"
          />
        );
      },
    },
    {
      header: "Last Salary Drawn",
      width: "9rem",
      align: "right",
      cell: (r) => (
        <Input
          type="number"
          min={0}
          step={0.01}
          decimals={2}
          value={r.last_salary_drawn}
          onChange={(e) =>
            setExperienceAt(r.key, { last_salary_drawn: e.target.value })
          }
          aria-label="Last salary drawn"
        />
      ),
    },
    {
      header: "Reason For Leaving",
      cell: (r) => (
        <Input
          uppercase
          value={r.reason_for_leaving}
          onChange={(e) =>
            setExperienceAt(r.key, { reason_for_leaving: e.target.value })
          }
          aria-label="Reason for leaving"
        />
      ),
    },
    {
      header: "Details",
      cell: (r) => (
        <Input
          uppercase
          value={r.details}
          onChange={(e) => setExperienceAt(r.key, { details: e.target.value })}
          aria-label="Details"
        />
      ),
    },
  ];

  const internalRefColumns: ChildGridColumn<InternalRefRow>[] = [
    {
      header: "Department",
      cell: (r) => (
        <MasterSelect
          id={`st-iref-dep-${r.key}`}
          options={departments}
          value={r.department_id || null}
          onChange={(v) => setInternalRefAt(r.key, { department_id: v ?? "" })}
        />
      ),
    },
    {
      header: "Name",
      cell: (r) => (
        // A colleague — the same staff list the Manager field uses, minus the
        // record being edited: a person cannot be their own internal referee.
        <Select
          value={r.referee_id}
          onChange={(e) =>
            setInternalRefAt(r.key, { referee_id: e.target.value })
          }
          aria-label="Internal referee"
        >
          <option value=""></option>
          {rows
            .filter((m) => m.id !== editId)
            .map((m) => (
              <option key={m.id} value={m.id} data-person={`${isWorker ? "worker" : "staff"}:${m.id}`}>
                {m.name}
              </option>
            ))}
        </Select>
      ),
    },
  ];

  /**
   * The two contact grids share every column but one, so the shape is written
   * once and the differing cell passed in — a copy-paste pair would be six
   * columns that could drift on the next edit.
   */
  function contactColumns<T extends { key: string }>(
    secondHeader: string,
    second: (r: T) => React.ReactNode,
    setAt: (key: string, patch: Record<string, string>) => void,
    get: (r: T, k: string) => string,
  ): ChildGridColumn<T>[] {
    const only = (k: string) =>
      k === "name" ? onlyLetters : k === "phone" || k === "mobile" ? onlyDigits : (v: string) => v;
    const text = (k: string, label: string, caps = true) => ({
      header: label,
      cell: (r: T) => (
        <Input
          uppercase={caps}
          inputMode={k === "phone" || k === "mobile" ? "numeric" : undefined}
          value={get(r, k)}
          onChange={(e) => setAt(r.key, { [k]: only(k)(e.target.value) })}
          aria-label={label}
        />
      ),
    });
    return [
      text("name", "Name"),
      { header: secondHeader, cell: second },
      text("address1", "Address"),
      text("address2", "Address 2"),
      // caps-input: exempt -- a phone number is digits, so uppercasing is a
      // no-op that still reads as if the field rewrote what was typed.
      { ...text("phone", "Phone No.", false), width: "9rem" },
      { ...text("mobile", "Mobile", false), width: "9rem" },
    ];
  }

  /**
   * OUTSIDE REFERENCE: NAME, DISTRICT, PHONE, then COMPANY NAME (user 2026-11-25). The table
   * has no company or district column, so they live in its two address lines —
   * `address1` is the company, `address2` the district. The relation picked earlier the
   * same day stays in `designation` and is no longer shown; the second number likewise.
   */
  const externalRefColumns: ChildGridColumn<ExternalRefRow>[] = [
    contactColumns<ExternalRefRow>(
      "Company Name",
      () => null,
      (key, patch) => setExternalRefAt(key, patch as Partial<ExternalRefRow>),
      (r, k) => (r as unknown as Record<string, string>)[k] ?? "",
    )[0],
    {
      header: "District",
      cell: (r) => (
        <Input
          uppercase
          value={r.address2}
          onChange={(e) => setExternalRefAt(r.key, { address2: onlyLetters(e.target.value) })}
          aria-label="District"
        />
      ),
    },
    {
      header: "Phone No.",
      width: "10rem",
      cell: (r) => (
        // caps-input: exempt -- a phone number is digits
        <Input
          uppercase={false}
          inputMode="numeric"
          maxLength={15}
          value={r.mobile || r.phone}
          onChange={(e) => setExternalRefAt(r.key, { mobile: onlyDigits(e.target.value), phone: "" })}
          aria-label="Phone number"
        />
      ),
    },
    {
      header: "Company Name",
      cell: (r) => (
        <Input
          uppercase
          value={r.address1}
          onChange={(e) => setExternalRefAt(r.key, { address1: e.target.value })}
          aria-label="Company name"
        />
      ),
    },
  ];

  /**
   * EMERGENCY CONTACT: NAME, RELATION, PHONE — NOTHING ELSE (user 2026-11-25). Relation is
   * picked from a list; the one Phone No. box writes the mobile column and shows a number
   * kept in the old Phone column until it is re-typed. Address, Address 2 and the second
   * number are no longer asked; their columns keep whatever they held.
   */
  const emergencyColumns: ChildGridColumn<EmergencyRow>[] = [
    contactColumns<EmergencyRow>(
      "Relation",
      () => null,
      (key, patch) => setEmergencyAt(key, patch as Partial<EmergencyRow>),
      (r, k) => (r as unknown as Record<string, string>)[k] ?? "",
    )[0],
    {
      header: "Relation",
      // pick-once: exempt -- two contacts may share a relation (two brothers)
      cell: (r) => (
        <Select
          aria-label="Relation"
          typeable={false}
          value={r.relation}
          onChange={(e) => setEmergencyAt(r.key, { relation: e.target.value })}
        >
          <option value="" />
          {r.relation && !(EMERGENCY_RELATIONS as readonly string[]).includes(r.relation) && (
            <option value={r.relation}>{r.relation}</option>
          )}
          {EMERGENCY_RELATIONS.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </Select>
      ),
    },
    {
      header: "Phone No.",
      width: "10rem",
      cell: (r) => (
        // caps-input: exempt -- a phone number is digits
        <Input
          uppercase={false}
          inputMode="numeric"
          maxLength={15}
          value={r.mobile || r.phone}
          onChange={(e) => setEmergencyAt(r.key, { mobile: onlyDigits(e.target.value), phone: "" })}
          aria-label="Phone number"
        />
      ),
    },
  ];

  const shiftColumns: ChildGridColumn<ShiftRow>[] = [
    {
      header: "Shift",
      cell: (r) => (
        <MasterSelect
          id={`sh-cat-${r.key}`}
          options={shiftCategories}
          value={r.shift_category_id || null}
          onChange={(v) => setShiftAt(r.key, { shift_category_id: v ?? "" })}
        />
      ),
    },
    {
      header: "From",
      width: "10rem",
      cell: (r) => (
        <Input
          type="date"
          value={r.effective_from}
          onChange={(e) =>
            setShiftAt(r.key, { effective_from: e.target.value })
          }
          aria-label="Effective from"
        />
      ),
    },
    {
      /**
       * BLANK MEANS STILL ON IT — not a far-future date. "Unknown end" and
       * "ends in 2099" are different facts and only one is true, which is why
       * the column is nullable (0554).
       */
      header: "To",
      width: "10rem",
      cell: (r) => (
        <Input
          type="date"
          min={r.effective_from || undefined}
          value={r.effective_to}
          onChange={(e) => setShiftAt(r.key, { effective_to: e.target.value })}
          aria-label="Effective to - blank while current"
        />
      ),
    },
    {
      header: "Notes",
      cell: (r) => (
        <Input
          uppercase
          value={r.notes}
          onChange={(e) => setShiftAt(r.key, { notes: e.target.value })}
          aria-label="Notes"
        />
      ),
    },
  ];

  const nominationColumns: ChildGridColumn<NominationRow>[] = [
    {
      /* THE NOMINEE IS PICKED FROM FAMILY MEMBERS (user 2026-11-27: "family members should
         show drop down for nominee"). The column always held a person's name in practice
         (RANJUDEVI, JADUMANI …), so it still stores the NAME, as typed on Family Background —
         no migration, and every saved row reads back. A name no longer on the family list
         stays on its row, so reopening a record never blanks a nominee. One person once.
         ADULTS ONLY (same day: "only above 18 can be applicable"): 18 or over, by Date of Birth
         or else the typed Age, and alive. A member with no age given is not offered — the
         placeholder says to fill the age on Family Members. */
      header: "Nominee",
      unique: (r) => r.nomination_for,
      cell: (r) => {
        const named = family.filter((m) => {
          if (!m.name.trim() || m.alive === false) return false;
          const age = ageFrom(m.date_of_birth) ?? (m.stated_age.trim() ? Number(m.stated_age) : null);
          return age !== null && age >= 18;
        });
        const held = r.nomination_for.trim();
        const taken = new Set(
          nominations.filter((x) => x.key !== r.key).map((x) => x.nomination_for.trim()).filter(Boolean),
        );
        return (
          <Select
            aria-label="Nominee"
            typeable={false}
            value={r.nomination_for}
            onChange={(e) => setNominationAt(r.key, { nomination_for: e.target.value })}
          >
            <option value="">{named.length ? "" : "No family member aged 18 or over — fill Age on Family Members"}</option>
            {held && !named.some((m) => m.name.trim() === held) && <option value={held}>{held}</option>}
            {named.map((m) => (
              <option key={m.key} value={m.name.trim()} disabled={taken.has(m.name.trim())}>
                {m.name.trim()}
                {m.relation ? ` (${m.relation})` : ""}
                {taken.has(m.name.trim()) ? " (already added)" : ""}
              </option>
            ))}
          </Select>
        );
      },
    },
  ];

  /**
   * WHAT IS STOPPING A SAVE, AND WHICH SECTION HOLDS IT. `canSave` is DERIVED —
   * never a hand-assembled `!!name.trim() && …`, which is a list a screen can
   * forget to extend. `fields` mirrors the `required` props below, so the red
   * `*`, the cursor hold and this list cannot disagree.
   */
  // Shifts is a worker row only; `personSections` is where that is decided.
  /**
   * "+ Add" from the command palette / URL intent opens the SAME blank record
   * the button does — the pre-filled unit and the cleared child lists come
   * with it. Declared HERE, below every piece of state `openAdd` resets,
   * because a hook callback may not name a variable declared later in the
   * component (react-hooks/immutability) — and still above the early return,
   * where every hook in this file lives (AGENTS.md).
   */
  useCreateIntent(openAdd);
  // MY PROFILE ▸ Edit (2026-11-13) links here with `?open=<own id>` so the editor opens at once
  // rather than on a second read-only page. Only ever the caller's own row: the page already
  // redirects any other id, and this ignores one that is not `selfRow`.
  //
  // ANY PERSON IN THE LIST, SINCE 2026-11-30 (user, artifact "HR Keeps Its Place": "hr la staff
  // la edit la vittu vera module ku pona thiruba hr ku varum pothu antha edit screen la than
  // irukkanum"). Staff and Workers reopen the person the tab remembers, so leaving the editor
  // for another module and coming back lands in it. Only a row this list already holds — the
  // server scoped `rows` to the operator's units — so an id from elsewhere still opens nothing.
  useOpenIntent((id) => {
    if (selfRow) {
      if (id === selfRow.id) openEdit(selfRow);
      return;
    }
    const r = rows.find((x) => x.id === id);
    if (r) openEdit(r);
  });
  /* The tab remembers the open record (user 2026-11-30, "Keep My Place"). A new,
     unsaved person has no id to come back to, so it is not remembered. */
  useTabResume(
    pathname,
    showForm && editId && (selfRow ? editId === selfRow.id : rows.some((x) => x.id === editId))
      ? `?open=${editId}`
      : null,
  );

  // My Profile offers the PERSONAL sections only (2026-11-20, lib/hr/self-profile.ts); the set
  // stays declared there so the rail and the save cannot disagree.
  // MANAGEMENT (owners, user 2026-11-21: "just basic details for them"): the editor offers
  // Identity, Engagement (where the Type is, so it can be switched back) and Address only.
  const mgmt = !isWorker && isManagement(form);
  // MY PROFILE IS THE NEW STAFF SCREEN LESS EMPLOYMENT DETAILS (user 2026-11-25); the ID No,
  // photo and e-mail show locked. What a self-save may write is lib/hr/self-profile.ts.
  const railSections = selfRow
    ? personSections(kind).filter((s) => s.key !== "detail-posting" && s.key !== "shifts")
    : mgmt
      ? // NEW STAFF'S SHAPE (user 2026-11-28): five coloured pages — MANAGEMENT_PAGES.
        MANAGEMENT_PAGES.map((p): PersonSectionRow => ({ key: p.key, label: p.label, icon: p.icon }))
      : personSections(kind);
  /** The full editor: Personal Info also draws Basics, Physical and Medical. */
  const mergePersonal = !mgmt;
  // Salary Registry / Bank Details load as the record opens, so clicking either page shows its
  // form at once rather than "Loading…" (user 2026-11-28).
  const payKind = isWorker ? "worker" : "staff";
  useEffect(() => {
    if (showForm && mgmt) void prefetchPersonPay(payKind, editId);
  }, [showForm, mgmt, payKind, editId]);

  const validity = sectionValidity({
    sections: railSections.map((s) => ({ key: s.key })),
    values: form,
    fields: [
      {
        section: "detail-person",
        id: "st-code",
        label: "ID No",
        required: codeEditable,
        empty: () => !(editCode ?? "").trim(),
      },
      {
        section: "detail-person",
        id: "st-name",
        label: "Name",
        required: true,
        empty: (f) => !String(f.name ?? "").trim(),
      },
      /**
       * THE PHOTOGRAPH (client 2026-09-18: "photo should be mand").
       *
       * NO `id`, deliberately. Every other entry here names a DOM id so a
       * blocked Save can land the cursor on the offending box — the photo has
       * no box, and it lives in the profile column beside the rail rather than
       * inside a section, so it is on screen whichever section is open. The
       * toast names it and the star in that column is already visible; there is
       * nothing to scroll to. `section: "detail"` only decides which rail row
       * the reveal opens, and Detail is where the rest of the identity lives.
       */
      {
        section: "detail-person",
        label: "Photo",
        // Not on My Profile: the person cannot upload it (the Admin's, 2026-11-13), so
        // requiring it would leave a record with no photo unsaveable by its owner.
        // Nor for Management (owners): basic details only (user 2026-11-21).
        required: !selfRow && !mgmt,
        empty: (f) => !String(f.photo_url ?? "").trim(),
      },
      /**
       * THE AADHAAR COPY (user 2026-11-25: "Aadhaar is mandatory"). Not a box either — a
       * file on ID Documents ▸ Document Numbers. A new record holds it until Save; an
       * existing one asks the register (`aadhaarOnFile`).
       */
      /*
       * THE FULL ADDRESS IS MANDATORY, BOTH OF THEM (user 2026-11-25): No., Address Lines
       * 1 and 2, City, District, State and Pin. "Same as Permanent" answers the second from
       * the first. District and State are required only once the columns exist
       * (`districtLive`, migration 0937): before that they cannot be saved, and requiring
       * them would refuse every record the moment it was reopened.
       */
      ...(
        [
          ["Permanent No.", "perm_address1", false],
          ["Permanent Address Line 1", "perm_address2", false],
          ["Permanent Address Line 2", "perm_address3", false],
          ["Permanent City", "perm_city", false],
          ["Permanent District", "perm_district", false],
          ["Permanent State", "perm_state", false],
          ["Permanent Pin", "perm_pin", false],
          ["Correspondence No.", "perm_address1", true],
          ["Correspondence Address Line 1", "perm_address2", true],
          ["Correspondence Address Line 2", "perm_address3", true],
          ["Correspondence City", "perm_city", true],
          ["Correspondence District", "perm_district", true],
          ["Correspondence State", "perm_state", true],
          ["Correspondence Pin", "perm_pin", true],
        ] as const
      ).map(([label, permKey, corr]) => ({
        section: "addresses",
        label,
        required: mergePersonal && (districtLive || !/_(district|state)$/.test(permKey)),
        empty: () => {
          const key = (corr && !form.corr_same_as_permanent ? permKey.replace("perm_", "corr_") : permKey) as keyof PersonInput;
          return !String(form[key] ?? "").trim();
        },
      })),
      // CUG = Yes needs its 10-digit number (0948, user 2026-11-28).
      {
        section: "detail-posting",
        id: "st-cug-number",
        label: "CUG Number",
        required: true,
        empty: (f) => !!f.has_cug && String(f.cug_number ?? "").length !== 10,
      },
      {
        section: "documents",
        label: "Aadhaar Card copy",
        required: mergePersonal,
        empty: () =>
          editId
            ? aadhaarOnFile?.id === editId && !aadhaarOnFile.has
            : !pendingProofs.files.AADHAAR,
      },
    ],
  });

  /**
   * A BLOCKED SAVE EXPLAINS ITSELF AND GOES THERE. `goToSection` opens the
   * section holding the field (only one pane is mounted at a time) and lands
   * the cursor on it — the reason `sectionValidity` reports a section key and
   * not just a message.
   */
  const revealFirstProblem = () => {
    // Every required field sits on Personal Information's first tab (Identity).
    setPartTab((t) => ({
      ...t,
      [`${editId ?? "new"}:detail-person`]: "detail-person",
      [`${editId ?? "new"}:documents`]: "documents-document-numbers",
    }));
    if (codeDup) {
      toastError(codeDup);
      shellRef.current?.goToSection("detail-person", { fieldId: "st-code" });
      return;
    }
    const p = validity.first;
    if (!p) return;
    toastError(p.message);
    shellRef.current?.goToSection(
      p.section,
      p.fieldId ? { fieldId: p.fieldId } : "problem",
    );
  };

  const touched = (keys: string[]) =>
    keys.some((k) => {
      const f = (form as Record<string, unknown>)[k];
      const d = (DEFAULTS as Record<string, unknown>)[k];
      return f !== d && !(f === "" && d == null) && !(f == null && d === "");
    });

  /**
   * EVERY PANE IS STILL BUILT, whichever rail row now shows it. `PANES` is the
   * old list of section keys; `personSections` returns the six rows that
   * present them, and `MERGED` below says which goes where.
   */
  const buildSection = (s: (typeof railSections)[number]): FullScreenSection => {
    // `sub` and `groupOnly` must both reach the shell. `groupOnly` was dropped
    // here once, so the shell never learned Salary Registry was a category and
    // opened its empty pane.
    const base = {
      key: s.key,
      label: s.label,
      icon: s.icon,
      sub: s.sub,
      groupOnly: s.groupOnly,
    };
    switch (s.key) {
      case "detail-person":
        return {
          ...base,
          done: touched([
            "guardian_name",
            "guardian_relation",
            "mother_name",
            "name",
          ]),
          content: (
            <div className="space-y-6">
              {/*
                THE LEGACY DETAIL TAB, IN FIVE NAMED GROUPS.

                Legacy draws this as one dense screen of bordered panels —
                Pay(Statutory), Pay(Actual), Migrant Worker, the date column, a
                pay-mode block. The panels go, per the de-clutter rule; the
                GROUPING stays, because it is the only thing telling a statutory
                gross from an actual one, or an employee's PF rate from an
                employer's. A heading above a row of fields carries that at no
                cost in frames.

                EVERY FIELD IS `sm` — 3 of 12, FOUR to a row — and the track
                is NOT capped. That is the house default (LAYOUT.md §3), and
                this screen had neither.

                It was `lg` in a `max-w-3xl` track, which is the rule the twelve
                HR master SHEETS were given: those are small dialogs of four to
                eight fields, where two-per-line reads better and an uncapped
                six-of-twelve would stretch each box to half a dialog. Carrying
                that here was the mistake — this is a full-screen overlay with
                ~40 fields, so the cap left the right half of the screen empty
                and turned ten rows into twenty (client 2026-09-09: "why right
                side this much space is wasted use that also").

                The exception is Guardian, at `md`: it is one field holding TWO
                controls (the relation and the name), so at `sm` the name box
                would be narrower than any other on the screen.
              */}

              {/*
                THE IDENTITY BLOCK — NINE FIELDS, THREE TO A ROW, in legacy's
                own three groups (client 2026-09-09).

                Legacy draws them as three COLUMNS read downwards:

                  ID No        Mother Name    Department
                  Name         Designation    Location
                  S/O […]      Category       Division

                A CSS grid flows ACROSS, so reproducing that picture literally
                would put Tab through ID No → Mother Name → Department → Name,
                which is a poor order to type in. The three groups are what
                carry the meaning, so each legacy COLUMN becomes a ROW here:
                identity, then the parent/role pair, then the posting. Same
                nine fields, same three groupings, and Tab runs along a row the
                way it does everywhere else in this app.

                ## WIDTHS ARE SIZED TO THE DATA AGAIN (client 2026-09-11)

                This block was nine identical `md` boxes, and the whole screen
                was one repeated rectangle — which is precisely what the client
                called out: "it looks like an excel sheet ... every box has same
                size, but maybe address need a bigger one, id no like small
                number needs small ones right".

                THIS REVERSES `doc/ui/LAYOUT.md` §3 FOR THIS EDITOR, and the
                reversal is the point rather than an oversight. §3's "ONE WIDTH,
                EVERY FIELD" is itself a client decision (2026-07-29) taken on
                the Applicant sheet, where size-to-data had produced "ragged
                whitespace". Both calls are the same client looking at the same
                trade-off from opposite sides, and the later one wins — see §3,
                which now records both.

                What keeps this from becoming the raggedness §3 warned about is
                that EVERY ROW STILL SUMS TO EXACTLY 12. Ragged is a row of 11
                with a 1-unit hole, not a row of unequal boxes. Here:

                  ID No 2 + Name 4 + Guardian 3 + Mother Name 3 = 12
                  Designation 3 + Category 3 + Department 3 + Location 3 = 12
                  Division 3

                AND THE WHOLE SCALE STEPPED DOWN ON 2026-09-12. The first cut
                answered "size to the data" with `lg` (6 of 12) for a name, which
                put THREE boxes on a row spanning the full pane — the client
                compared it to Order Entry, where six fields share a row, and
                asked for "small small boxes according to the need, for example
                for name only medium box is enough, for number small boxes".

                So the range is now xs (2) · sm (3) · md (4) and nothing wider:
                `lg` is what made a row hold three. Order Entry reaches six per
                row with the same 12-column track and `xs` boxes — the track was
                never the difference, the sizes were.

                Nothing in the build can catch a row that overflows (§3 says so
                explicitly), so the arithmetic is written down here and checked
                by hand against every group in this file.
              */}
              <FieldGrid>
                {/* Row 1 — who this person is */}
                <Field
                  label="ID No"
                  size="xs"
                  htmlFor="st-code"
                  required={codeEditable}
                >
                  {/*
                    A NEW WORKER STARTS FROM THE NEXT NUMBER (`nextCodePreview`);
                    A NEW STAFF MEMBER STARTS EMPTY (2026-11-16). EDITABLE, and what is
                    typed is saved — workers since 2026-11-11, staff since
                    2026-11-16. Only My Profile keeps it `readOnly`.
                  */}
                  <>
                    <Input
                      id="st-code"
                      value={editCode ?? ""}
                      readOnly={!codeEditable}
                      onChange={(e) => setEditCode(e.target.value)}
                      {...dupFieldProps(codeDup, "st-code")}
                    />
                    <DuplicateError error={codeDup} id="st-code" />
                  </>
                </Field>

                <Field label="Name" size="md" required htmlFor="st-name">
                  <Input
                    id="st-name"
                    uppercase
                    value={form.name}
                    onChange={(e) => set({ name: onlyLetters(e.target.value) })}
                    required
                  />
                </Field>

                {/*
                  THE LEGACY "S/O" PAIR IS ONE FIELD WITH TWO CONTROLS — a
                  relationship word and the name it points at. Two columns in
                  0534, because a record that loses which is which cannot print
                  either; one `Field` here, because "S/O RAMASAMY" is a single
                  answer to a single question.
                */}
                <Field label="Guardian" size="sm" htmlFor="st-guardian-name">
                  {/* `data-field-pair`: two controls that make ONE line. Under the lines
                      style the 75% cap goes on the pair, not on each half —
                      otherwise the relation box took 75% of its own width and
                      the name box 75% of what was left, and the pair ran past
                      every other line in the column (client 2026-09-16: "the
                      guardian line is too big"). */}
                  <div data-field-pair className="flex items-center gap-2">
                    {/* PICKED, NOT TYPED, AND NO LINE OF ITS OWN (user 2026-11-25,
                        screenshot 092702: "there is no line needed for the S/O"; then
                        "guardian dropdown should drop down like other dropdowns"). The
                        app's own dropdown, so its list looks like every other one, with
                        `typeable={false}` so a keystroke cannot land in it ("S/Ojhhjkj"
                        → "No matches"), and drawn flat before the name's line
                        (`[data-guardian-relation]`, globals.css). */}
                    <span data-guardian-relation className="w-[3.25rem] shrink-0">
                      <Select
                        aria-label="Guardian relation"
                        typeable={false}
                        className="w-full"
                        value={form.guardian_relation ?? ""}
                        onChange={(e) =>
                          setKin({
                            guardian_relation:
                              (e.target
                                .value as PersonInput["guardian_relation"]) ||
                              null,
                          })
                        }
                      >
                        {GUARDIAN_RELATIONS.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </Select>
                    </span>
                    <Input
                      id="st-guardian-name"
                      // The relation is fixed at `w-24` above and the NAME
                      // takes what is left (client 2026-09-16: "that S/O line
                      // can be small, guardian name line should be long").
                      // `min-w-0` is not optional beside it: a flex item will
                      // not shrink below its content without it, so a long name
                      // would push the pair past the end of its line.
                      className="min-w-0 flex-1"
                      uppercase
                      value={form.guardian_name ?? ""}
                      onChange={(e) =>
                        setKin({ guardian_name: onlyLetters(e.target.value) || null })
                      }
                    />
                  </div>
                </Field>

                {/* Row 2 — parentage and role */}
                <Field label="Mother Name" size="sm" htmlFor="st-mother">
                  <Input
                    id="st-mother"
                    uppercase
                    value={form.mother_name ?? ""}
                    onChange={(e) =>
                      setKin({ mother_name: onlyLetters(e.target.value) || null })
                    }
                  />
                </Field>

                {/* NO STATUS / BLOCKED SWITCHES (client 2026-09-30: removed
                    from the form, then from the profile card as well —
                    "inactive and blocked button remove pannidu"). The record
                    still carries both; the profile card and the list SHOW
                    them as badges. */}
              </FieldGrid>
            </div>
          ),
        };

      case "detail-posting":
        return {
          ...base,
          done: touched([
            "category_id",
            "department_id",
            "designation_id",
            "division_id",
            "location_id",
          ]),
          content: (
            <div className="space-y-6">
              <FieldGrid>
                {/* DEPARTMENT FIRST, DESIGNATION SECOND (user 2026-11-25). */}
                <Field label="Department" size="sm" htmlFor="st-department">
                  <MasterSelect
                    id="st-department"
                    options={departments}
                    value={form.department_id}
                    onChange={(v) => {
                      /* THE DEPARTMENT'S HOD IS THE MANAGER (user 2026-11-14:
                         "the manager field should automatically filled from
                         the approval flow"). A department with no HOD clears a
                         Manager only if it was the old department's HOD, so a
                         manager picked by hand is never wiped. The HOD's own
                         record gets their own name — asked for, not a slip. */
                      const head = isWorker || !v ? undefined : deptHeads[v];
                      const wasAuto =
                        !!form.manager_id && form.manager_id === deptHeads[form.department_id ?? ""];
                      set({
                        department_id: v,
                        ...(head ? { manager_id: head } : wasAuto ? { manager_id: null } : {}),
                      });
                    }}
                  />
                </Field>

                {/*
                  FROM THE MASTER (0548). It was a free-text box until then —
                  the note here used to say so and defer the change, because
                  turning a text column into a foreign key has to migrate what
                  is already stored. That repair is now in the migration, and it
                  was free to do: `staff` held no rows.
                */}
                <Field label="Designation" size="sm" htmlFor="st-designation">
                  <MasterSelect
                    id="st-designation"
                    options={designations}
                    value={form.designation_id}
                    onChange={(v) => set({ designation_id: v })}
                  />
                </Field>

                {/* Division, Card No and Classification are WORKER fields only
                    (user 2026-11-16: "while adding the new staff, remove
                    division, card num, classification"). Hidden, not cleared:
                    a staff row that already holds one keeps it on save. */}
                {isWorker && (
                  <Field label="Division" size="sm" htmlFor="st-division">
                    <MasterSelect
                      id="st-division"
                      options={divisions}
                      value={form.division_id}
                      onChange={(v) => set({ division_id: v })}
                    />
                  </Field>
                )}
                <Field label="Category" size="sm" htmlFor="st-category">
                  <MasterSelect
                    id="st-category"
                    options={categories}
                    value={form.category_id}
                    onChange={(v) => set({ category_id: v })}
                  />
                </Field>

                {/*
                  THE UNIT IS THE SESSION'S UNIT, AND NOBODY PICKS IT HERE
                  (client 2026-09-16: "i don't even want the dropdown for it,
                  if it's head office in the top, as a whole in staff location
                  it should be default as HO, nobody should edit it").

                  A person belongs to the unit they are entered under — the
                  Location switcher in the top bar — so this box only SHOWS
                  it. On a new record that is the session's current unit; on an
                  existing one it is the unit the record was created under,
                  which is what the row actually stores. `readOnly`, never
                  `disabled`: a read-only field leaves the Tab path on its own
                  and stays selectable, and it never holds (AGENTS.md). The
                  save path is unchanged — `location_id` is on the form, just
                  not on a control.
                */}
                <Field label="Location" size="sm" htmlFor="st-location" skipTab>
                  {/* THE ONE WAY A UNIT CHANGES is a transfer (user 2026-11-23) — never by
                      typing here. The button sits only on a saved record, for HR. */}
                  <div className="flex gap-2">
                    <Input
                      id="st-location"
                      readOnly
                      className="min-w-0 flex-1"
                      value={
                        nameOfOption(locations, form.location_id) ??
                        nameOfOption(locations, currentLocationId) ??
                        ""
                      }
                    />
                    {editId && !selfRow && canCreate && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          setTransfer([{ id: editId, name: form.name || copy.entity, locationId: form.location_id ?? null }])
                        }
                      >
                        Transfer
                      </Button>
                    )}
                  </div>
                </Field>
              </FieldGrid>
              {editId && !selfRow && <TransferHistory kind={kind} id={editId} refreshKey={transferKey} />}
              {transfer && (
                <TransferSheet
                  kind={kind}
                  people={transfer}
                  onClose={() => setTransfer(null)}
                  onDone={() => {
                    setTransfer(null);
                    setTransferKey((k) => k + 1);
                    router.refresh();
                    // They now belong to another unit: back to this unit's list.
                    cancel();
                  }}
                />
              )}
            </div>
          ),
        };

      case "employment-engagement":
        return {
          ...base,
          done: touched([
            "biometric_id",
            "card_no",
            "employee_classification",
            "employment_type",
            "grade",
            "manager_id",
            "pay_frequency",
            "week_off",
          ]),
          content: (
            <div className="space-y-6">
              <FieldGrid>
                <Field label="Type" size="sm" htmlFor="st-type">
                  <Select
                    id="st-type"
                    value={form.employment_type}
                    onChange={(e) =>
                      set({
                        employment_type: e.target
                          .value as PersonInput["employment_type"],
                      })
                    }
                  >
                    {(isWorker ? EMPLOYMENT_TYPES : STAFF_EMPLOYMENT_TYPES).map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field
                  label={copy.payFrequency}
                  size="sm"
                  htmlFor="st-salary-paid"
                >
                  <Select
                    id="st-salary-paid"
                    value={form.pay_frequency}
                    onChange={(e) =>
                      set({
                        pay_frequency: e.target
                          .value as PersonInput["pay_frequency"],
                      })
                    }
                  >
                    {PAY_FREQUENCIES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </Select>
                </Field>

                {/* No Manager for the owners — nobody is above them (user 2026-11-21). */}
                {!mgmt && (
                <Field label="Manager" size="sm" htmlFor="st-manager">
                  {/*
                    A manager is another staff member, so the options are this
                    screen's own rows — minus the record being edited, because
                    a person cannot report to themselves and the FK would
                    happily store it.
                  */}
                  <Select
                    id="st-manager"
                    value={form.manager_id ?? ""}
                    onChange={(e) =>
                      set({ manager_id: e.target.value || null })
                    }
                  >
                    <option value=""></option>
                    {rows
                      // The HOD may be their own manager (see Department above).
                      .filter((m) => m.id !== editId || m.id === form.manager_id)
                      .map((m) => (
                        <option key={m.id} value={m.id} data-person={`${isWorker ? "worker" : "staff"}:${m.id}`}>
                          {m.name}
                        </option>
                      ))}
                  </Select>
                </Field>
                )}

                <Field label="Week Off" size="sm" htmlFor="st-week-off">
                  <Select
                    id="st-week-off"
                    value={form.week_off ?? ""}
                    onChange={(e) =>
                      set({
                        week_off:
                          (e.target.value as PersonInput["week_off"]) || null,
                      })
                    }
                  >
                    {/* Blank is a real answer: no fixed weekly off. */}
                    <option value=""></option>
                    {WEEK_DAYS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </Select>
                </Field>

                {isWorker && (
                  <Field label="Card No" size="sm" htmlFor="st-card">
                    <Input
                      id="st-card"
                      uppercase
                      value={form.card_no ?? ""}
                      onChange={(e) => set({ card_no: e.target.value || null })}
                    />
                  </Field>
                )}

                {/*
                  THE USER ID ENROLLED ON THE BIOMETRIC READER — read it OFF
                  the device (Menu ▸ User Management), never assigned here. It
                  is the device's own numbering and will not match the employee
                  code unless somebody deliberately made them agree.
                  Shared by staff and workers since 2026-10-23: office staff
                  punch on the same readers the factory does.
                */}
                <Field label="Biometric ID" size="sm" htmlFor="st-biometric">
                  <Input
                    id="st-biometric"
                    uppercase
                    value={form.biometric_id ?? ""}
                    onChange={(e) =>
                      set({ biometric_id: e.target.value || null })
                    }
                  />
                </Field>

                <TextField
                  label="Grade"
                  size="xs"
                  value={form.grade}
                  onChange={(v) => set({ grade: v })}
                  id="od-grade"
                />
                {isWorker && (
                  <TextField
                    label="Classification"
                    value={form.employee_classification}
                    onChange={(v) => set({ employee_classification: v })}
                    id="od-class"
                    size="md"
                  />
                )}
              </FieldGrid>
            </div>
          ),
        };

      case "employment-worker-terms-and-wages":
        return {
          ...base,
          done: touched([
            "contractor_id",
            "ctc_per_shift",
            "hourly_wage",
            "piece_rate",
            "prod_dept_id",
            "shift_wage_per_day",
            "worker_type",
          ]),
          content: (
            <div className="space-y-6">
              <FieldGrid>
                {/* Legacy's "Type" — the wage BASIS, which is what
                    `computeActualWage` branches on (lib/hr/calc.ts). Not
                    the same question as Employment Type above, which is
                    Permanent / Temporary / Contract. */}
                <Field label="Rate Type" size="sm" htmlFor="wk-type">
                  <Select
                    id="wk-type"
                    value={(form as WorkerInput).worker_type}
                    onChange={(e) =>
                      set({
                        worker_type: e.target
                          .value as WorkerInput["worker_type"],
                      } as Partial<PersonInput>)
                    }
                  >
                    {WORKER_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {WORKER_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field
                  label="Under Contractor"
                  size="sm"
                  htmlFor="wk-contractor"
                >
                  <MasterSelect
                    id="wk-contractor"
                    options={contractors}
                    value={(form as WorkerInput).contractor_id}
                    onChange={(v) =>
                      set({ contractor_id: v } as Partial<PersonInput>)
                    }
                  />
                </Field>

                {/* The production department the worker is ON, which is a
                    different question from the Department they belong to
                    — 0553 keeps them as two columns for that reason. */}
                <Field label="Prod. Dept" size="sm" htmlFor="wk-prod-dept">
                  <MasterSelect
                    id="wk-prod-dept"
                    options={departments}
                    value={(form as WorkerInput).prod_dept_id}
                    onChange={(v) =>
                      set({ prod_dept_id: v } as Partial<PersonInput>)
                    }
                  />
                </Field>

                <MoneyField
                  size="sm"
                  id="wk-ctc"
                  label="CTC / Shift"
                  value={(form as WorkerInput).ctc_per_shift}
                  onChange={(v) =>
                    set({ ctc_per_shift: v } as Partial<PersonInput>)
                  }
                />

                {/* The wage basis itself. Legacy puts these on its own
                    rate panel; here they follow Rate Type, which is what
                    decides which of the three is read. */}
                <MoneyField
                  id="wk-shift-wage"
                  label="Shift Wage / Day"
                  value={(form as WorkerInput).shift_wage_per_day}
                  onChange={(v) =>
                    set({ shift_wage_per_day: v } as Partial<PersonInput>)
                  }
                />
                <MoneyField
                  id="wk-hourly"
                  label="Hourly Wage"
                  value={(form as WorkerInput).hourly_wage}
                  onChange={(v) =>
                    set({ hourly_wage: v } as Partial<PersonInput>)
                  }
                />
                <MoneyField
                  id="wk-piece"
                  label="Piece Rate"
                  value={(form as WorkerInput).piece_rate}
                  onChange={(v) =>
                    set({ piece_rate: v } as Partial<PersonInput>)
                  }
                />
              </FieldGrid>
            </div>
          ),
        };

      case "employment-service-dates":
        return {
          ...base,
          done: touched([
            "date_of_confirmation",
            "date_of_leaving",
            "date_of_probation",
            "joined_date",
            "has_cug",
          ]),
          content: (
            <div className="space-y-6">
              <FieldGrid>
                {/* DOJ is `joined_date` — 0534 deliberately did NOT add a
                    second column meaning the same thing. */}
                <DateField
                  id="st-joined"
                  label="Date of Joining"
                  value={form.joined_date ?? null}
                  onChange={(v) => set({ joined_date: v })}
                />
                <DateField
                  id="st-dop"
                  label="Date of Probation"
                  value={form.date_of_probation}
                  onChange={(v) => set({ date_of_probation: v })}
                />
                <DateField
                  id="st-doc"
                  label="Date of Confirmation"
                  value={form.date_of_confirmation}
                  onChange={(v) => set({ date_of_confirmation: v })}
                />
                <DateField
                  id="st-dol"
                  label="Date of Leaving"
                  value={form.date_of_leaving}
                  onChange={(v) => set({ date_of_leaving: v })}
                />
                {/* CUG — the company-issued mobile (0948, user 2026-11-28: "yes or no drop down,
                    yes means number need to type"). No clears the number, so a No never keeps
                    one; Yes makes the number mandatory, 10 digits. */}
                {/* ONE LINE (user 2026-11-28, screenshot 103802: "yes or no needs small space …
                    bring the number to the same line near to yes or no"): a short Yes / No, and
                    on Yes the number box beside it. The field is required only while Yes, so the
                    empty number holds the cursor and blocks Save. */}
                <Field label="CUG" size="sm" htmlFor="st-has-cug" required={form.has_cug}>
                  <div className="flex items-center gap-2">
                    {/* Just "Yes" and its arrow wide — the holder sets the width, since the
                        dropdown's own box fills whatever it sits in. */}
                    <div className="w-[3.75rem] shrink-0 [&_input]:!w-full [&_input]:!max-w-full [&_[data-field-trigger]]:!w-full [&_[data-field-trigger]]:!max-w-full">
                      <Select
                        id="st-has-cug"
                        typeable={false}
                        className="!w-full !min-w-0 !max-w-full"
                        value={form.has_cug ? "yes" : "no"}
                        onChange={(e) =>
                          set(
                            e.target.value === "yes"
                              ? { has_cug: true }
                              : { has_cug: false, cug_number: null },
                          )
                        }
                      >
                        <option value="no">No</option>
                        <option value="yes">Yes</option>
                      </Select>
                    </div>
                    {form.has_cug && (
                      <Input
                        id="st-cug-number"
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        aria-label="CUG Number"
                        placeholder="10-digit number"
                        className="min-w-0 flex-1"
                        value={form.cug_number ?? ""}
                        onChange={(e) => set({ cug_number: onlyDigits(e.target.value) || null })}
                      />
                    )}
                  </div>
                </Field>
              </FieldGrid>
            </div>
          ),
        };

      case "statutory-tax":
        return {
          ...base,
          done: touched(["pan_no", "tds_applicable"]),
          content: (
            <div className="space-y-6">
              <FieldGrid>
                {/*
                  ESI AND PF ARE NOT HERE ANY MORE. They were two booleans on
                  this tab; legacy puts them on NOMINATION as a three-state
                  (Yes / No / Exempted) with a number and two dates, and 0536
                  made the booleans derived from that status by a trigger. A
                  toggle here would have looked like it controlled something
                  the database overwrites on the same statement.
                */}

                {/*
                  PAN AND TDS MOVED HERE FROM THE BANK TAB (client
                  2026-09-09). They were sitting with the account details
                  because legacy's Detail tab draws them near Pay Mode — but a
                  PAN is a tax identifier and TDS is a deduction rule, so they
                  belong with the other statutory facts, not with where the
                  salary is sent.
                */}
                {!mergePersonal && (
                  <Field label="PAN No" size="sm" htmlFor="st-pan">
                    {/* Typing lowercase is fine: the Zod schema uppercases and
                        shape-checks it, and the column carries the same regex. */}
                    <Input
                      id="st-pan"
                      uppercase
                      maxLength={10}
                      value={form.pan_no ?? ""}
                      onChange={(e) => set({ pan_no: e.target.value || null })}
                    />
                  </Field>
                )}

                <Field label="TDS" size="sm">
                  <div className="flex h-8 items-center">
                    <Toggle
                      checked={form.tds_applicable}
                      onChange={(v) => set({ tds_applicable: v })}
                      label="Applicable"
                    />
                  </div>
                </Field>
              </FieldGrid>
            </div>
          ),
        };

      case "statutory-worker-category":
        return {
          ...base,
          done: touched([
            "disability_pct",
            "disability_type",
            "international_worker",
            "migrant_worker",
          ]),
          content: (
            <div className="space-y-6">
              <FieldGrid>
                <Field label="Migrant Worker" size="sm">
                  <div className="flex h-8 items-center">
                    <Toggle
                      checked={form.migrant_worker}
                      onChange={(v) => set({ migrant_worker: v })}
                      ariaLabel="Migrant Worker"
                    />
                  </div>
                </Field>

                <Field label="International Worker" size="sm">
                  <div className="flex h-8 items-center">
                    <Toggle
                      checked={form.international_worker}
                      onChange={(v) => set({ international_worker: v })}
                      ariaLabel="International Worker"
                    />
                  </div>
                </Field>

                {/*
                  Legacy offers L / H / V / No as four radios. Blank IS "No" —
                  the absence of a category — so it is the empty option rather
                  than a fifth stored value (0534 models it the same way).
                */}
                <Field
                  label="Physically Challenged"
                  size="sm"
                  htmlFor="st-disability"
                >
                  <Select
                    id="st-disability"
                    value={form.disability_type ?? ""}
                    onChange={(e) =>
                      set({
                        disability_type:
                          (e.target.value as PersonInput["disability_type"]) ||
                          null,
                      })
                    }
                  >
                    <option value="">No</option>
                    {DISABILITY_TYPES.map((d) => (
                      <option key={d} value={d}>
                        {DISABILITY_LABELS[d]}
                      </option>
                    ))}
                  </Select>
                </Field>

                {/* Only meaningful once a category is chosen — disabled
                    rather than hidden, so the row does not reflow as the
                    operator changes the answer above it. */}
                <MoneyField
                  size="xs"
                  id="st-disability-pct"
                  label="Disability %"
                  max={100}
                  disabled={!form.disability_type}
                  value={form.disability_pct}
                  onChange={(v) => set({ disability_pct: v })}
                />
              </FieldGrid>
            </div>
          ),
        };

      case "shifts":
        return {
          ...base,
          done: childPayload.shifts.length > 0,
          content: (
            <div className="space-y-2">
              {/*
                A LIST OF SPELLS, not a field on Detail. `workers` carries
                `shift_wage_per_day` and `ctc_per_shift` — those are RATES;
                this says which shift, and for which dates (0554).

                The database refuses overlapping spells, so a save that would
                put someone on two shifts on one day comes back as an error
                rather than quietly making "which shift that day"
                unanswerable.
              */}
              {childrenLoading ? (
                <LoadingRows />
              ) : (
                /*
                  EVERY GRID ON THIS EDITOR IS A ROW OF LABELLED FIELDS, not a
                  table line — Family Details and Work Experience went first
                  (client 2026-09-12: "i want like this freely not in a in
                  line box") and the rest followed on the same day ("do the
                  same for the other grids also"), so no two lists on one
                  record read differently.

                  `forceCards` + `flatRows` are a pair: the second is a
                  cards-mode modifier and is a no-op alone. Labels and cells
                  are read off `columns`; `required` is forwarded because in
                  cards mode the grid renders the row itself and a required
                  column would otherwise draw the star and lose the hold
                  (AGENTS.md ▸ "A GRID THAT RENDERS ITS OWN ROW").
                */
                <ChildGrid<ShiftRow>
                  columns={shiftColumns}
                  forceCards
                  flatRows
                  renderMobileRow={(row, i) => (
                    <div className="flex gap-3">
                      {/* THE ROW'S NUMBER, ON THE FIRST LINE OF ITS CONTENT (client
                          2026-09-16: "the numbering looks odd ... it should show at
                          the 1st line of the content"). It was `rowSummary`, which
                          draws a band ABOVE the fields — a whole line spent on one
                          digit. As a gutter it sits beside the first field instead,
                          and the row's ✕ goes back to the corner where a grid with no
                          band puts it.
                          `h-9` matches the field row it aligns with, so the digit is
                          centred on that line rather than floating above it. */}
                      <span
                        aria-hidden
                        className="flex h-9 w-4 shrink-0 items-center text-xs font-semibold tabular-nums text-muted-foreground"
                      >
                        {i + 1}
                      </span>
                      <FieldGrid className="min-w-0 flex-1">
                        {shiftColumns.map((c, ci) => (
                          <Field
                            key={ci}
                            label={c.header}
                            required={c.required}
                            size="sm"
                          >
                            {c.cell(row, i)}
                          </Field>
                        ))}
                      </FieldGrid>
                    </div>
                  )}
                  rows={shifts}
                  onAdd={() => setShifts((xs) => [...xs, blankShift(newKey())])}
                  onRemove={(r) =>
                    setShifts((xs) => xs.filter((x) => x.key !== r.key))
                  }
                  addLabel="+ Add shift"
                  seedRow
                />
              )}
            </div>
          ),
        };

      /* MANAGEMENT STAFF ▸ SALARY (2026-11-21) — the actual pay, on the record itself. The same
         columns Salary Registry edits for everyone else; an owner has no ESI / PF to declare. */
      /* MANAGEMENT STAFF ONLY ▸ SALARY REGISTRY / BANK DETAILS (user 2026-11-28: "for only
         management staff bring them inside"). The same form People ▸ Salary Registry / Bank
         Details opens, saved by this record's Save. */
      case "mgmt-salary":
        return {
          ...base,
          done: !!(payDraft.salary?.salary.act_gross ?? form.act_gross),
          content: (
            <PersonPayPane
              kind="salary"
              personKind={kind}
              id={editId}
              onDraft={onSalaryDraft}
              draft={payChanged.salary ? payDraft.salary : undefined}
            />
          ),
        };

      case "mgmt-bank":
        return {
          ...base,
          done: !!(payDraft.bank?.account.ac_no ?? bankAccounts[0]?.ac_no)?.trim(),
          content: (
            <PersonPayPane
              kind="bank"
              personKind={kind}
              id={editId}
              onDraft={onBankDraft}
              draft={payChanged.bank ? payDraft.bank : undefined}
            />
          ),
        };

      case "addresses":
        return {
          ...base,
          done: !!form.perm_address1 || !!form.corr_address1,
          content: (
            /*
              PERMANENT AND CORRESPONDENCE SIDE BY SIDE, EACH ONE LINE PER FIELD
              (client 2026-09-16: "for addresses temp and permanent can be in
              same field side by side, and address can be stack one by one
              like no, address like one line by line").

              `SectionGrid` + two `SectionColumn`s is the repo's own two-column
              shape, so the screen writes no `grid-cols-*` of its own and the
              columns fall to one below `@4xl`. Inside each column every field
              is `size="full"`: LAYOUT.md §3 keeps `full` for things that are
              not fields, and this is the client asking for the paper-form
              reading — a column of lines, No. then the address then City —
              which is a decision about THIS pane, not a new default.

              "No." is the door or building number and the two lines under it
              are the rest, which is how an address is dictated here. The
              columns are `perm_address1..3` / `corr_address1..3` (0535), three
              free-text lines each, and always were.
            */
            // Short labels: the editor's 10.5rem label column left half of each
            // address column empty (user 2026-11-20: "shrink this space").
            <div data-labels="short">
            <SectionGrid twoUpFrom="2xl">
              {/* `frameless`: the two blocks had a box each, and a box around
                  a column of lines is the grid look the lines style exists to
                  leave behind (client 2026-09-16: "there is a box over both
                  addresses, i don't want that"). The label and its inset stay
                  so the two columns still read as two. */}
              <SectionColumn>
                {/* ONE * ON THE HEADING, NOT ON EVERY LINE (user 2026-11-25, screenshot 191328):
                    the whole address is mandatory; Save checks each field. */}
                <DetailSection
                  label={<>Permanent Address{mergePersonal && <span className="ml-0.5 text-danger" aria-label="required">*</span>}</>}
                  cols={12}
                  frameless
                >
                  <Field label="No." size="full" htmlFor="st-perm-1">
                    <Input
                      id="st-perm-1"
                      uppercase
                      value={form.perm_address1 ?? ""}
                      onChange={(e) =>
                        set({ perm_address1: e.target.value || null })
                      }
                    />
                  </Field>
                  <Field label="Address Line 1" size="full" htmlFor="st-perm-2">
                    <Input
                      id="st-perm-2"
                      uppercase
                      value={form.perm_address2 ?? ""}
                      onChange={(e) =>
                        set({ perm_address2: e.target.value || null })
                      }
                    />
                  </Field>
                  <Field label="Address Line 2" size="full" htmlFor="st-perm-3">
                    <Input
                      id="st-perm-3"
                      uppercase
                      value={form.perm_address3 ?? ""}
                      onChange={(e) =>
                        set({ perm_address3: e.target.value || null })
                      }
                    />
                  </Field>
                  <Field label="City" size="full" htmlFor="st-perm-city">
                    <Input
                      id="st-perm-city"
                      uppercase
                      value={form.perm_city ?? ""}
                      onChange={(e) =>
                        set({ perm_city: onlyLetters(e.target.value) || null })
                      }
                    />
                  </Field>
                  <Field label="District" size="full" htmlFor="st-perm-district">
                    <Input
                      id="st-perm-district"
                      uppercase
                      value={form.perm_district ?? ""}
                      onChange={(e) => set({ perm_district: onlyLetters(e.target.value) || null })}
                    />
                  </Field>
                  <Field label="State" size="full" htmlFor="st-perm-state">
                    <Input
                      id="st-perm-state"
                      uppercase
                      value={form.perm_state ?? ""}
                      onChange={(e) => set({ perm_state: onlyLetters(e.target.value) || null })}
                    />
                  </Field>
                  <Field label="Pin" size="full" htmlFor="st-perm-pin">
                    <Input
                      inputMode="numeric"
                      id="st-perm-pin"
                      value={form.perm_pin ?? ""}
                      onChange={(e) =>
                        set({ perm_pin: onlyDigits(e.target.value) || null })
                      }
                    />
                  </Field>
                  <Field label="Phone" size="full" htmlFor="st-perm-ph">
                    <Input
                      inputMode="numeric"
                      id="st-perm-ph"
                      value={form.perm_phone ?? ""}
                      onChange={(e) =>
                        set({ perm_phone: onlyDigits(e.target.value) || null })
                      }
                    />
                  </Field>
                </DetailSection>
              </SectionColumn>

              <SectionColumn>
                <DetailSection
                  label={<>Correspondence Address{mergePersonal && <span className="ml-0.5 text-danger" aria-label="required">*</span>}</>}
                  cols={12}
                  frameless
                >
                  {/*
                    "SAME AS PERMANENT" COPIES ONCE AND KEEPS THE FLAG. Ticking
                    it fills the correspondence fields from the permanent ones
                    so the operator can see what will be saved — the flag is
                    stored as well (0535), because it records the INTENT to
                    keep them in step, which the copied values alone cannot.
                    The fields below stay visible and read-only while it is on:
                    an operator who ticked it needs to SEE what will be saved.
                  */}
                  <Field label="Same as Permanent" size="full">
                    <div className="flex h-8 items-center">
                      <Toggle
                        checked={form.corr_same_as_permanent}
                        onChange={(v) =>
                          set(
                            v
                              ? {
                                  corr_same_as_permanent: true,
                                  corr_address1: form.perm_address1,
                                  corr_address2: form.perm_address2,
                                  corr_address3: form.perm_address3,
                                  corr_city: form.perm_city,
                                  corr_district: form.perm_district,
                                  corr_state: form.perm_state,
                                  corr_pin: form.perm_pin,
                                  corr_phone: form.perm_phone,
                                }
                              : { corr_same_as_permanent: false },
                          )
                        }
                        label="Copy from permanent"
                      />
                    </div>
                  </Field>
                  <Field label="No." size="full" htmlFor="st-corr-1">
                    <Input
                      id="st-corr-1"
                      uppercase
                      readOnly={form.corr_same_as_permanent}
                      value={form.corr_address1 ?? ""}
                      onChange={(e) =>
                        set({ corr_address1: e.target.value || null })
                      }
                    />
                  </Field>
                  <Field label="Address Line 1" size="full" htmlFor="st-corr-2">
                    <Input
                      id="st-corr-2"
                      uppercase
                      readOnly={form.corr_same_as_permanent}
                      value={form.corr_address2 ?? ""}
                      onChange={(e) =>
                        set({ corr_address2: e.target.value || null })
                      }
                    />
                  </Field>
                  <Field label="Address Line 2" size="full" htmlFor="st-corr-3">
                    <Input
                      id="st-corr-3"
                      uppercase
                      readOnly={form.corr_same_as_permanent}
                      value={form.corr_address3 ?? ""}
                      onChange={(e) =>
                        set({ corr_address3: e.target.value || null })
                      }
                    />
                  </Field>
                  <Field label="City" size="full" htmlFor="st-corr-city">
                    <Input
                      id="st-corr-city"
                      uppercase
                      readOnly={form.corr_same_as_permanent}
                      value={form.corr_city ?? ""}
                      onChange={(e) =>
                        set({ corr_city: onlyLetters(e.target.value) || null })
                      }
                    />
                  </Field>
                  <Field label="District" size="full" htmlFor="st-corr-district">
                    <Input
                      id="st-corr-district"
                      uppercase
                      readOnly={form.corr_same_as_permanent}
                      value={form.corr_district ?? ""}
                      onChange={(e) => set({ corr_district: onlyLetters(e.target.value) || null })}
                    />
                  </Field>
                  <Field label="State" size="full" htmlFor="st-corr-state">
                    <Input
                      id="st-corr-state"
                      uppercase
                      readOnly={form.corr_same_as_permanent}
                      value={form.corr_state ?? ""}
                      onChange={(e) => set({ corr_state: onlyLetters(e.target.value) || null })}
                    />
                  </Field>
                  <Field label="Pin" size="full" htmlFor="st-corr-pin">
                    <Input
                      inputMode="numeric"
                      id="st-corr-pin"
                      readOnly={form.corr_same_as_permanent}
                      value={form.corr_pin ?? ""}
                      onChange={(e) =>
                        set({ corr_pin: onlyDigits(e.target.value) || null })
                      }
                    />
                  </Field>
                  <Field label="Phone" size="full" htmlFor="st-corr-ph">
                    <Input
                      inputMode="numeric"
                      id="st-corr-ph"
                      readOnly={form.corr_same_as_permanent}
                      value={form.corr_phone ?? ""}
                      onChange={(e) =>
                        set({ corr_phone: onlyDigits(e.target.value) || null })
                      }
                    />
                  </Field>
                </DetailSection>
              </SectionColumn>
            </SectionGrid>
            </div>
          ),
        };

      case "personal-basics":
        return {
          ...base,
          done: touched([
            "date_of_birth",
            "email",
            "gender",
            "marital_status",
            "mother_tongue",
            "nationality",
            "place_of_birth",
            "religion",
            "stated_age",
          ]),
          content: (
            <div className="space-y-6">
              <FieldGrid>
                <DateField
                  id="st-dob"
                  label="Date of Birth"
                  value={form.date_of_birth}
                  onChange={(v) => set({ date_of_birth: v })}
                />
                {/*
                  TYPED UNLESS THERE IS A DATE OF BIRTH — then the arithmetic
                  wins and the box goes read-only.

                  It was read-only always, which was wrong for the case the
                  legacy box exists for: an operator entering an older
                  worker's record often has "about 45" and no date at all, and
                  had nowhere to put it (client 2026-09-09). `stated_age`
                  (0537) is where that goes; it is never read when
                  `date_of_birth` is present.

                  Same rule as Work Experience's Duration, and `skipTab` only
                  applies while it is derived — a field the operator must be
                  able to type in cannot be off the typing path.
                */}
                <Field
                  label="Age"
                  size="xs"
                  htmlFor="st-age"
                  skipTab={!!form.date_of_birth}
                  hint={form.date_of_birth ? "From date of birth" : undefined}
                >
                  {form.date_of_birth ? (
                    <Input
                      id="st-age"
                      readOnly
                      value={ageFrom(form.date_of_birth) ?? "—"}
                    />
                  ) : (
                    <Input
                      id="st-age"
                      type="number"
                      min={0}
                      max={120}
                      value={form.stated_age ?? ""}
                      onChange={(e) =>
                        set({
                          stated_age:
                            e.target.value === ""
                              ? null
                              : Number(e.target.value),
                        })
                      }
                    />
                  )}
                </Field>
                <Field label="Place of Birth" size="md" htmlFor="st-pob">
                  <Input
                    id="st-pob"
                    uppercase
                    value={form.place_of_birth ?? ""}
                    onChange={(e) =>
                      set({ place_of_birth: onlyLetters(e.target.value) || null })
                    }
                  />
                </Field>

                {/*
                  GENDER, not "Sex" (client 2026-09-09). The column followed
                  the label in 0550 rather than staying behind: the list's
                  third value is "Trans Gender", so `sex` was describing the
                  wrong thing from the day it was written.
                */}
                <Field label="Gender" size="sm" htmlFor="st-gender">
                  <Select
                    id="st-gender"
                    value={form.gender ?? ""}
                    onChange={(e) =>
                      set({
                        gender:
                          (e.target.value as PersonInput["gender"]) || null,
                      })
                    }
                  >
                    <option value=""></option>
                    {GENDERS.map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field label="Marital Status" size="sm" htmlFor="st-marital">
                  <Select
                    id="st-marital"
                    value={form.marital_status ?? ""}
                    onChange={(e) =>
                      set({
                        marital_status:
                          (e.target.value as PersonInput["marital_status"]) ||
                          null,
                      })
                    }
                  >
                    <option value=""></option>
                    {MARITAL_STATUSES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field label="Nationality" size="sm" htmlFor="st-nationality">
                  <Input
                    id="st-nationality"
                    uppercase
                    value={form.nationality ?? ""}
                    onChange={(e) =>
                      set({ nationality: onlyLetters(e.target.value) || null })
                    }
                  />
                </Field>

                <Field label="Religion" size="sm" htmlFor="st-religion">
                  <Input
                    id="st-religion"
                    uppercase
                    value={form.religion ?? ""}
                    onChange={(e) => set({ religion: onlyLetters(e.target.value) || null })}
                  />
                </Field>

                <TextField
                  label="Mother Tongue"
                  allow="letters"
                  value={form.mother_tongue}
                  onChange={(v) => set({ mother_tongue: v })}
                  id="od-tongue"
                  size="sm"
                />

                {/*
                  `type="email"` — which also opts the field OUT of CAPITALS
                  by construction (`Input` exempts by type), because a mailbox
                  name and a URL path can both be case-sensitive. Same
                  carve-out AGENTS.md ▸ CAPITALS makes.
                */}
                <Field label="E-Mail" size="md" htmlFor="st-email">
                  <Input
                    id="st-email"
                    type="email"
                    value={form.email ?? ""}
                    // On My Profile the email is how the login finds this
                    // record, so it is HR's to change (lib/hr/self-profile.ts).
                    readOnly={!!selfRow}
                    onChange={(e) => set({ email: e.target.value || null })}
                  />
                </Field>
              </FieldGrid>
            </div>
          ),
        };

      case "personal-physical":
        return {
          ...base,
          done: touched([
            "blood_group",
            "eye_sight",
            "height_cm",
            "identification_mark_1",
            "identification_mark_2",
            "weight_kg",
          ]),
          content: (
            <div className="space-y-6">
              <FieldGrid>
                {/*
                  A LIST, NOT A TEXT BOX. "O+", "O positive" and "o +ve" are
                  one fact typed three ways, and a statutory form needs one of
                  them — 0535 constrains the column to the same eight.
                */}
                <Field label="Blood Group" size="xs" htmlFor="st-blood">
                  <Select
                    id="st-blood"
                    value={form.blood_group ?? ""}
                    onChange={(e) =>
                      set({
                        blood_group:
                          (e.target.value as PersonInput["blood_group"]) ||
                          null,
                      })
                    }
                  >
                    <option value=""></option>
                    {BLOOD_GROUPS.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </Select>
                </Field>

                {/* Height and weight are stored ONCE (0556) — legacy prints
                    the same pair on two of these popups. */}
                <DecimalField
                  label="Height (cm)"
                  value={form.height_cm}
                  onChange={(v) => set({ height_cm: v })}
                  id="od-height"
                />
                <DecimalField
                  label="Weight (kg)"
                  value={form.weight_kg}
                  onChange={(v) => set({ weight_kg: v })}
                  id="od-weight"
                />
                <TextField
                  label="Eye Sight"
                  value={form.eye_sight}
                  onChange={(v) => set({ eye_sight: v })}
                  id="od-eyesight"
                />
                <Field
                  label="Identification Mark 1"
                  size="sm"
                  htmlFor="st-mark-1"
                >
                  <Input
                    id="st-mark-1"
                    uppercase
                    value={form.identification_mark_1 ?? ""}
                    onChange={(e) =>
                      set({ identification_mark_1: e.target.value || null })
                    }
                  />
                </Field>

                <Field
                  label="Identification Mark 2"
                  size="sm"
                  htmlFor="st-mark-2"
                >
                  <Input
                    id="st-mark-2"
                    uppercase
                    value={form.identification_mark_2 ?? ""}
                    onChange={(e) =>
                      set({ identification_mark_2: e.target.value || null })
                    }
                  />
                </Field>
              </FieldGrid>
            </div>
          ),
        };

      case "personal-medical":
        return {
          ...base,
          done: touched([
            "handicap_details",
            "major_operation",
            "operation_details",
            "physique_illness",
            "willing_donate_blood",
          ]),
          content: (
            <div className="space-y-6">
              {/* SAME ON A PHONE AS ON THE WEB (user 2026-11-26, screenshots 092656 / 092703): the
                  phone used to swap the two switches for a "Has / is" box of chips (2026-09-30);
                  it now shows the Major Operation and Blood Donor switches like the desktop. */}
              <FieldGrid>
                {/* Phone order: Operation Details (when it applies), Physique /
                    Illness, then Handicap Details — `order` on the wrappers, so
                    the desktop order is untouched. The hides sit on WRAPPERS:
                    the lines style gives `[data-field]` an unlayered
                    `display: grid`, which would beat a class on the Field. */}
                <div>
                  <TextField
                    label="Handicap Details"
                    value={form.handicap_details}
                    onChange={(v) => set({ handicap_details: v })}
                    id="od-handicap"
                    size="md"
                  />
                </div>
                <div>
                  <Field label="Major Operation" size="sm">
                    <Toggle
                      checked={form.major_operation}
                      onChange={(v) => set({ major_operation: v })}
                      ariaLabel="Major Operation"
                    />
                  </Field>
                </div>
                {/* Only when it applies, on a phone: Major Operation is on, or
                    details were already typed — a value on file is never
                    hidden just because the chip is off. */}
                <div>
                  <TextField
                    label="Operation Details"
                    value={form.operation_details}
                    onChange={(v) => set({ operation_details: v })}
                    id="od-operation"
                    size="md"
                  />
                </div>
                <div>
                  <Field label="Blood Donor" size="sm">
                    <Toggle
                      checked={form.willing_donate_blood}
                      onChange={(v) => set({ willing_donate_blood: v })}
                      ariaLabel="Willing To Donate Blood"
                    />
                  </Field>
                </div>
                <TextField
                  label="Physique / Illness"
                  value={form.physique_illness}
                  onChange={(v) => set({ physique_illness: v })}
                  id="bg-physique"
                  size="md"
                />
              </FieldGrid>
            </div>
          ),
        };

      case "documents-document-numbers":
        // ATTACHED, NOT TYPED (user 2026-11-25: "remove all the lines asking, just attaching
        // a file; Aadhaar is mandatory, everything else additional"). The full editor shows
        // only the ID-proof cards and Additional Documents (`IdProofUploads`, drawn under
        // this part by `body`); My Profile keeps its typed numbers below.
        if (mergePersonal)
          return {
            ...base,
            done: editId ? aadhaarOnFile?.id === editId && aadhaarOnFile.has : !!pendingProofs.files.AADHAAR,
            content: null,
          };
        return {
          ...base,
          done: touched([
            "aadhaar_no",
            "driving_licence_no",
            "driving_licence_valid_upto",
            "election_card_no",
            "insurance_policy_no",
            "passbook_no",
            "passport_no",
            "passport_valid_upto",
            "ration_card_no",
            "uan_no",
          ]),
          content: (
            <div className="space-y-6">
              <FieldGrid>
                {/*
                  Twelve digits. The Zod schema strips spaces and checks the
                  shape; the column carries the same regex (0535). The
                  Verhoeff CHECKSUM is deliberately not enforced — see the
                  note there.
                */}
                {/* The full editor ATTACHES Aadhaar, ration card and driving licence on
                    Tax & Special Status instead of typing them (user 2026-11-23); the
                    stored numbers are untouched, and the legacy form still shows them. */}
                {/* PAN sits with the identity numbers in the full editor (the Staff Application
                    Form, 2026-11-24); the legacy form keeps it on Tax. */}
                {mergePersonal && (
                  <Field label="PAN No" size="sm" htmlFor="st-pan">
                    <Input
                      id="st-pan"
                      uppercase
                      maxLength={10}
                      value={form.pan_no ?? ""}
                      onChange={(e) => set({ pan_no: e.target.value || null })}
                    />
                  </Field>
                )}
                {!mergePersonal && (<>
                <Field label="Aadhaar" size="sm" htmlFor="st-aadhaar">
                  <Input
                    id="st-aadhaar"
                    inputMode="numeric"
                    maxLength={12}
                    value={form.aadhaar_no ?? ""}
                    onChange={(e) =>
                      set({ aadhaar_no: onlyDigits(e.target.value) || null })
                    }
                  />
                </Field>
                <Field label="Driving Lic. No" size="sm" htmlFor="st-dl">
                  <Input
                    id="st-dl"
                    uppercase
                    value={form.driving_licence_no ?? ""}
                    onChange={(e) =>
                      set({ driving_licence_no: e.target.value || null })
                    }
                  />
                </Field>
                <DateField
                  id="st-dl-valid"
                  label="Valid Upto"
                  value={form.driving_licence_valid_upto}
                  onChange={(v) => set({ driving_licence_valid_upto: v })}
                />
                </>)}
                <TextField
                  label="Passport No"
                  value={form.passport_no}
                  onChange={(v) => set({ passport_no: v })}
                  id="en-passport"
                />
                <DateField
                  label="Valid Upto"
                  value={form.passport_valid_upto}
                  onChange={(v) => set({ passport_valid_upto: v })}
                  id="en-passport-upto"
                />
                <TextField
                  label="Election Card No"
                  value={form.election_card_no}
                  onChange={(v) => set({ election_card_no: v })}
                  id="en-election"
                />
                {!mergePersonal && (
                <TextField
                  label="Ration Card No"
                  value={form.ration_card_no}
                  onChange={(v) => set({ ration_card_no: v })}
                  id="en-ration"
                />
                )}
                <TextField
                  label="Passbook No"
                  value={form.passbook_no}
                  onChange={(v) => set({ passbook_no: v })}
                  id="en-passbook"
                />
                <TextField
                  label="Insurance Policy No"
                  value={form.insurance_policy_no}
                  onChange={(v) => set({ insurance_policy_no: v })}
                  id="en-ins"
                />
                {/* The Universal Account Number — the PF identity that follows
                    a person between employers, so it belongs with the
                    documents they bring rather than in PF Details, which is
                    about THIS job. */}
                <TextField
                  label="UAN No."
                  allow="digits"
                  value={form.uan_no}
                  onChange={(v) => set({ uan_no: v })}
                  id="en-uan"
                />
              </FieldGrid>
            </div>
          ),
        };

      case "documents-copies-collected":
        return {
          ...base,
          done: touched([
            "id_submitted_aadhaar",
            "id_submitted_dl",
            "id_submitted_mark_sheet",
            "id_submitted_others",
            "id_submitted_pan",
            "id_submitted_passport",
            "id_submitted_ration",
            "id_submitted_specify",
            "id_submitted_tc",
            "id_submitted_vote_id",
          ]),
          content: (
            <div className="space-y-6">
              {/* WHAT WAS ACTUALLY COLLECTED, beside the numbers rather than on
                  a pane of its own. A tick here and the number above are two
                  halves of one question and were three rail rows apart.
                  `data-toggle-grid`: on a phone these nine switches sit three
                  to a row instead of one per line, and Others Specify takes
                  the full row (client 2026-09-30) — globals.css, beside the
                  rest of the lines layout. */}
              <div data-toggle-grid>
                <FieldGrid>
                  <Field label="DL" size="sm">
                    <Toggle
                      checked={form.id_submitted_dl}
                      onChange={(v) => set({ id_submitted_dl: v })}
                      ariaLabel="DL"
                    />
                  </Field>
                  <Field label="Vote ID" size="sm">
                    <Toggle
                      checked={form.id_submitted_vote_id}
                      onChange={(v) => set({ id_submitted_vote_id: v })}
                      ariaLabel="Vote ID"
                    />
                  </Field>
                  <Field label="Ration Card" size="sm">
                    <Toggle
                      checked={form.id_submitted_ration}
                      onChange={(v) => set({ id_submitted_ration: v })}
                      ariaLabel="Ration Card"
                    />
                  </Field>
                  <Field label="Passport" size="sm">
                    <Toggle
                      checked={form.id_submitted_passport}
                      onChange={(v) => set({ id_submitted_passport: v })}
                      ariaLabel="Passport"
                    />
                  </Field>
                  <Field label="TC" size="sm">
                    <Toggle
                      checked={form.id_submitted_tc}
                      onChange={(v) => set({ id_submitted_tc: v })}
                      ariaLabel="TC"
                    />
                  </Field>
                  <Field label="Mark Sheet" size="sm">
                    <Toggle
                      checked={form.id_submitted_mark_sheet}
                      onChange={(v) => set({ id_submitted_mark_sheet: v })}
                      ariaLabel="Mark Sheet"
                    />
                  </Field>
                  <Field label="Aadhaar" size="sm">
                    <Toggle
                      checked={form.id_submitted_aadhaar}
                      onChange={(v) => set({ id_submitted_aadhaar: v })}
                      ariaLabel="Aadhaar"
                    />
                  </Field>
                  <Field label="PAN Card" size="sm">
                    <Toggle
                      checked={form.id_submitted_pan}
                      onChange={(v) => set({ id_submitted_pan: v })}
                      ariaLabel="PAN Card"
                    />
                  </Field>
                  <Field label="Others" size="sm">
                    <Toggle
                      checked={form.id_submitted_others}
                      onChange={(v) => set({ id_submitted_others: v })}
                      ariaLabel="Others"
                    />
                  </Field>
                  <TextField
                    label="Others Specify"
                    value={form.id_submitted_specify}
                    onChange={(v) => set({ id_submitted_specify: v })}
                    id="od-specify"
                    size="md"
                  />
                </FieldGrid>
              </div>
            </div>
          ),
        };

      case "documents-licences-held":
        return {
          ...base,
          done: touched([
            "four_wheeler_licence",
            "has_passport",
            "two_wheeler_licence",
          ]),
          content: (
            <div className="space-y-6">
              {/* HELD, not handed in — a licence the person owns rather than a
                  copy in the file, which is why it is its own question.

                  ONE ROW OF THREE TILES (client 2026-09-30, from the approved
                  mock-up: "wheeler nu pothuva vai, two four nu separate
                  pannidu, passport aa apdiye vachi, 1 row la 3 ayum"). The word
                  both licences share is said once, as a heading over Two and
                  Four; Passport keeps its own. The whole tile is the switch —
                  `Toggle`'s root is a <label> — so a phone taps a 44px box, not
                  a 36×20 pill. Tile text comes first and the switch sits on the
                  right (`flex-row-reverse`); Tab order is unchanged.
                  Cap: 3 tiles × ~7rem + 2 × 6px gaps ≈ 22rem — wide enough for
                  "Four" plus the switch, and no wider on a laptop. */}
              {/* NEW STAFF: LABEL : SWITCH, like every other page (user 2026-11-24: "fix the
                  other ID Documents tabs like other pages"). My Profile keeps the tiles. */}
              {mergePersonal ? (
                <FieldGrid>
                  {(
                    [
                      ["two_wheeler_licence", "Two Wheeler Licence"],
                      ["four_wheeler_licence", "Four Wheeler Licence"],
                      ["has_passport", "Passport"],
                    ] as const
                  ).map(([key, label]) => (
                    <Field key={key} label={label} size="sm">
                      <Toggle checked={form[key]} onChange={(v) => set({ [key]: v })} ariaLabel={label} />
                    </Field>
                  ))}
                </FieldGrid>
              ) : (
              <div className="grid max-w-[22rem] grid-cols-3 gap-x-1.5 gap-y-1">
                <span className="col-span-2 border-b-[1.5px] border-border pb-1 text-[10.5px] font-semibold uppercase tracking-[.08em] text-muted-foreground">
                  Wheeler Licence
                </span>
                <span className="pb-1 text-[10.5px] font-semibold uppercase tracking-[.08em] text-muted-foreground">
                  Passport
                </span>
                {(
                  [
                    ["two_wheeler_licence", "Two", "Two Wheeler Licence"],
                    ["four_wheeler_licence", "Four", "Four Wheeler Licence"],
                    ["has_passport", "Held", "Passport Held"],
                  ] as const
                ).map(([key, label, full]) => (
                  <Toggle
                    key={key}
                    checked={form[key]}
                    onChange={(v) => set({ [key]: v })}
                    label={label}
                    ariaLabel={full}
                    className="flex h-11 w-full flex-row-reverse justify-between rounded-[10px] border-[1.5px] border-border px-2.5 font-semibold has-[:checked]:border-primary has-[:checked]:bg-primary-soft"
                  />
                ))}
              </div>
              )}
            </div>
          ),
        };

      case "documents-verification":
        return {
          ...base,
          done: touched(["general_flag", "police_station"]),
          content: (
            <div className="space-y-6">
              <FieldGrid>
                {/*
                  MOVED HERE FROM THE BANK TAB (client 2026-09-09). A police
                  station is where a person is verified from — it sits with
                  the driving licence and the Aadhaar, not with their account
                  number.
                */}
                <Field label="Police Station" size="sm" htmlFor="st-police">
                  <Input
                    id="st-police"
                    uppercase
                    value={form.police_station ?? ""}
                    onChange={(e) =>
                      set({ police_station: onlyLetters(e.target.value) || null })
                    }
                  />
                </Field>

                {/*
                  Legacy labels this tick "Flag" and says nothing more about
                  it, so it is stored and shown as exactly that rather than
                  renamed to a guess about what it means (0535).
                */}
                <Field label="Flag" size="xs">
                  <div className="flex h-8 items-center">
                    <Toggle
                      checked={form.general_flag}
                      onChange={(v) => set({ general_flag: v })}
                      label={mergePersonal ? undefined : "Set"}
                      ariaLabel="Flag"
                    />
                  </div>
                </Field>
              </FieldGrid>
            </div>
          ),
        };

      case "education-schooling":
        return {
          ...base,
          done: education.some((r) => r.type_of_training.trim()),
          content: (
            <div className="space-y-6">
              {/* NO "Qualification" BOX (user 2026-11-25): it asked what the grid's Course /
                  Degree column already holds. `submit` saves the last course as the
                  person's qualification. */}
              {/* TWO GRIDS ON ONE PANE, as legacy draws them: schooling above,
                  trade training below. Each names itself because the rail row
                  names the PAIR — the one place a group heading still earns
                  its place now that the pane carries the section name. */}
              <ChildGrid<EducationRow>
                columns={educationColumns}
                forceCards
                flatRows
                renderMobileRow={(row, i) => (
                  <div className="flex gap-3">
                    {/* THE ROW'S NUMBER, ON THE FIRST LINE OF ITS CONTENT (client
                        2026-09-16: "the numbering looks odd ... it should show at
                        the 1st line of the content"). It was `rowSummary`, which
                        draws a band ABOVE the fields — a whole line spent on one
                        digit. As a gutter it sits beside the first field instead,
                        and the row's ✕ goes back to the corner where a grid with no
                        band puts it.
                        `h-9` matches the field row it aligns with, so the digit is
                        centred on that line rather than floating above it. */}
                    <span
                      aria-hidden
                      className="flex h-9 w-4 shrink-0 items-center text-xs font-semibold tabular-nums text-muted-foreground"
                    >
                      {i + 1}
                    </span>
                    <div data-edu-row="education" className="min-w-0 flex-1">
                      <FieldGrid>
                        {educationColumns.map((c, ci) => (
                          // The institution (last) takes a whole line of its own.
                          <div key={ci} data-span-all={ci === educationColumns.length - 1 || undefined}>
                            <Field label={c.header} required={c.required} size="sm">
                              {c.cell(row, i)}
                            </Field>
                          </div>
                        ))}
                      </FieldGrid>
                    </div>
                  </div>
                )}
                rows={education}
                onAdd={() =>
                  setEducation((xs) => [...xs, blankEducation(newKey())])
                }
                onRemove={(r) =>
                  setEducation((xs) => xs.filter((x) => x.key !== r.key))
                }
                addLabel="+ Add education"
                seedRow
              />
            </div>
          ),
        };

      case "education-technical-training":
        return {
          ...base,
          done: false,
          content: (
            <div className="space-y-6">
              <ChildGrid<TechnicalRow>
                columns={technicalColumns}
                forceCards
                flatRows
                renderMobileRow={(row, i) => (
                  <div className="flex gap-3">
                    {/* THE ROW'S NUMBER, ON THE FIRST LINE OF ITS CONTENT (client
                        2026-09-16: "the numbering looks odd ... it should show at
                        the 1st line of the content"). It was `rowSummary`, which
                        draws a band ABOVE the fields — a whole line spent on one
                        digit. As a gutter it sits beside the first field instead,
                        and the row's ✕ goes back to the corner where a grid with no
                        band puts it.
                        `h-9` matches the field row it aligns with, so the digit is
                        centred on that line rather than floating above it. */}
                    <span
                      aria-hidden
                      className="flex h-9 w-4 shrink-0 items-center text-xs font-semibold tabular-nums text-muted-foreground"
                    >
                      {i + 1}
                    </span>
                    <div data-edu-row="training" className="min-w-0 flex-1">
                      <FieldGrid>
                        {technicalColumns.slice(0, 3).map((c, ci) => (
                          <div key={ci}>
                            <Field label={c.header} required={c.required} size="sm">
                              {c.cell(row, i)}
                            </Field>
                          </div>
                        ))}
                        {/* Line 2: the institution, then its certificate (user 2026-11-25). */}
                        <div data-span-all className="flex flex-wrap items-center gap-x-5 gap-y-2" style={{ width: "100%" }}>
                          {technicalColumns.slice(3).map((c, ci) => (
                            <div key={ci} className={ci === 0 ? "min-w-0 flex-1 basis-full sm:basis-0" : "w-60 shrink-0"}>
                              <Field label={c.header} required={c.required} size="sm">
                                {c.cell(row, i)}
                              </Field>
                            </div>
                          ))}
                        </div>
                      </FieldGrid>
                    </div>
                  </div>
                )}
                rows={technical}
                onAdd={() =>
                  setTechnical((xs) => [...xs, blankTechnical(newKey())])
                }
                onRemove={(r) =>
                  setTechnical((xs) => xs.filter((x) => x.key !== r.key))
                }
                addLabel="+ Add technical detail"
                seedRow
              />
            </div>
          ),
        };

      case "languages":
        return {
          ...base,
          done: childPayload.languages.length > 0,
          content: (
            <div className="space-y-6">
              <ChildGrid<LanguageRow>
                columns={languageColumns}
                forceCards
                flatRows
                renderMobileRow={(row, i) => (
                  <div className="flex gap-3">
                    {/* THE ROW'S NUMBER, ON THE FIRST LINE OF ITS CONTENT (client
                        2026-09-16: "the numbering looks odd ... it should show at
                        the 1st line of the content"). It was `rowSummary`, which
                        draws a band ABOVE the fields — a whole line spent on one
                        digit. As a gutter it sits beside the first field instead,
                        and the row's ✕ goes back to the corner where a grid with no
                        band puts it.
                        `h-9` matches the field row it aligns with, so the digit is
                        centred on that line rather than floating above it. */}
                    <span
                      aria-hidden
                      className="flex h-9 w-4 shrink-0 items-center text-xs font-semibold tabular-nums text-muted-foreground"
                    >
                      {i + 1}
                    </span>
                    {/* ON ONE LINE IN NEW STAFF (user 2026-11-24: Languages Known moved into
                        Identity, and the two-line card pushed "+ Add language" off a laptop
                        screen) — the box, then its three switches beside it. */}
                    <div
                      className={
                        mergePersonal
                          ? "flex min-w-0 flex-1 flex-wrap items-center gap-x-6 gap-y-2"
                          : "min-w-0 flex-1 space-y-3"
                      }
                    >
                      {/* Only the Language cell rides the field track; the
                          three switches are the one row beneath it. */}
                      <div data-one-col className={mergePersonal ? "w-full max-w-md" : undefined}>
                      <FieldGrid >
                        <Field
                          label={languageColumns[0].header}
                          required={languageColumns[0].required}
                          size="sm"
                        >
                          {languageColumns[0].cell(row, i)}
                        </Field>
                      </FieldGrid>
                      </div>
                      {/* SPEAK · READ · WRITE ON ONE ROW, AT EVERY WIDTH
                          (client 2026-09-30: "read speak write in one row").
                          Stacked they spent three lines on three yes/no
                          answers on a phone, and the lines layout's two
                          columns split them across two rows on a laptop.
                          Each switch carries its own word, so no label column
                          is needed. */}
                      <div className="flex flex-nowrap items-center gap-x-2 sm:flex-wrap sm:gap-x-6 sm:gap-y-2">
                        <Toggle
                          checked={row.can_speak}
                          onChange={(v) =>
                            setLanguageAt(row.key, { can_speak: v })
                          }
                          label="Speak"
                        />
                        <Toggle
                          checked={row.can_read}
                          onChange={(v) =>
                            setLanguageAt(row.key, { can_read: v })
                          }
                          label="Read"
                        />
                        <Toggle
                          checked={row.can_write}
                          onChange={(v) =>
                            setLanguageAt(row.key, { can_write: v })
                          }
                          label="Write"
                        />
                      </div>
                    </div>
                  </div>
                )}
                rows={languages}
                onAdd={() =>
                  setLanguages((xs) => [...xs, blankLanguage(newKey())])
                }
                onRemove={(r) =>
                  setLanguages((xs) => xs.filter((x) => x.key !== r.key))
                }
                addLabel="+ Add language"
                seedRow
              />
            </div>
          ),
        };

      case "background-how-they-joined":
        return {
          ...base,
          done: touched([
            "interview_date",
            "through_advertisement",
            "through_voluntarily",
          ]),
          content: (
            <div className="space-y-6">
              {/* SAME ON A PHONE AS ON THE WEB (user 2026-11-26, screenshot 093051): the "Through"
                  chip box the phone used to show instead (2026-09-30) is gone; the switches show. */}
              {/* ONE LINE: Advertisement · Voluntarily · Interview Dt (user 2026-11-25). */}
              <div data-three-col>
              <FieldGrid>
                {/* The hides sit on WRAPPERS: the lines style gives
                    `[data-field]` an unlayered `display: grid`, which would
                    beat a `max-md:hidden` on the Field itself. */}
                <div>
                  <Field label="Through Our Advertisement" size="sm">
                    <Toggle
                      checked={form.through_advertisement}
                      onChange={(v) => set({ through_advertisement: v })}
                      ariaLabel="Through Our Advertisement"
                    />
                  </Field>
                </div>
                <div>
                  <Field label="Through Voluntarily" size="sm">
                    <Toggle
                      checked={form.through_voluntarily}
                      onChange={(v) => set({ through_voluntarily: v })}
                      ariaLabel="Through Voluntarily"
                    />
                  </Field>
                </div>
                {/* INTERVIEW THIRD, NO "THROUGH KNOWLEDGE" (user 2026-11-25). The
                    knowledge column keeps whatever it held. */}
                <DateField
                  label="Interview Dt"
                  value={form.interview_date}
                  onChange={(v) => set({ interview_date: v })}
                  id="en-interview"
                />
              </FieldGrid>
              </div>
            </div>
          ),
        };

      case "background-home-and-family":
        return {
          ...base,
          done: touched([
            "dependants",
            "earning_members",
            "house_type",
            "no_of_children",
            "occupation",
            "only_earning_member",
            "properties_owned",
          ]),
          content: (
            <div className="space-y-6">
              <FieldGrid>
                <TextField
                  label="Occupation"
                  allow="letters"
                  value={form.occupation}
                  onChange={(v) => set({ occupation: v })}
                  id="bg-occupation"
                />
                <TextField
                  label="House"
                  value={form.house_type}
                  onChange={(v) => set({ house_type: v })}
                  id="od-house"
                />
                <CountField
                  label="No Of Children"
                  value={form.no_of_children}
                  onChange={(v) => set({ no_of_children: v })}
                  id="bg-children"
                />
                <CountField
                  label="Dependants"
                  value={form.dependants}
                  onChange={(v) => set({ dependants: v })}
                  id="bg-dependants"
                />
                <CountField
                  label="Earning Members"
                  value={form.earning_members}
                  onChange={(v) => set({ earning_members: v })}
                  id="bg-earning"
                />
                <Field label="Only Earning Member" size="sm">
                  <Toggle
                    checked={form.only_earning_member}
                    onChange={(v) => set({ only_earning_member: v })}
                    ariaLabel="Only Earning Member"
                  />
                </Field>
                <TextField
                  label="Properties Owned"
                  value={form.properties_owned}
                  onChange={(v) => set({ properties_owned: v })}
                  id="bg-properties"
                  size="md"
                />
              </FieldGrid>
            </div>
          ),
        };

      case "background-conduct-and-achievements":
        return {
          ...base,
          done: touched([
            "achievement_details",
            "extra_curricular",
          ]),
          content: (
            <div className="space-y-6">
              {/* ACHIEVEMENTS ONLY (user 2026-11-25: "remove the conducts"): Disciplinary
                  Actions and Professional Membership (same day) are no longer asked here;
                  their columns keep whatever they held. */}
              <div className="grid gap-6 md:grid-cols-2">
                <NumberedLines
                  label="Achievements"
                  addLabel="+ Add achievement"
                  value={form.achievement_details}
                  onChange={(v) => set({ achievement_details: v })}
                  idPrefix="ach"
                />
                <NumberedLines
                  label="Extra Curricular Activities"
                  addLabel="+ Add activity"
                  value={form.extra_curricular}
                  onChange={(v) => set({ extra_curricular: v })}
                  idPrefix="xc"
                />
              </div>
            </div>
          ),
        };

      case "family":
        return {
          ...base,
          done: childPayload.family.length > 0,
          content: childrenLoading ? (
            <LoadingRows />
          ) : (
            /*
                A ROW OF LABELLED FIELDS, NOT A TABLE LINE (client 2026-09-12:
                "i want like this freely not in a in line box", pointing at the
                Detail pane).

                `forceCards` + `flatRows` is the pair `raagam-screen-layout`
                rule 4 names, and they go together: `flatRows` is a cards-mode
                MODIFIER, so on its own it is a silent no-op and the boxes stay.
                Together they give ONE frame for the grid with a hairline
                between records, rather than a bordered box per row — which the
                client rejected separately on 2026-08-19.

                The labels and cells are READ OFF `columns`, never retyped
                beside it, so a new column cannot leave the header and the card
                disagreeing. `required` is forwarded for the reason AGENTS.md
                spells out: in cards mode `ChildGrid` renders the row itself
                instead of wrapping each cell in a `RequiredScope`, so a column
                that declares `required` draws the star and loses the cursor
                hold unless the control is told as well.
              */
            <ChildGrid<FamilyRow>
              columns={familyColumns}
              rows={family}
              forceCards
              flatRows
              renderMobileRow={(row, i) => (
                <div className="flex gap-3">
                  {/* THE ROW'S NUMBER, ON THE FIRST LINE OF ITS CONTENT (client
                      2026-09-16: "the numbering looks odd ... it should show at
                      the 1st line of the content"). It was `rowSummary`, which
                      draws a band ABOVE the fields — a whole line spent on one
                      digit. As a gutter it sits beside the first field instead,
                      and the row's ✕ goes back to the corner where a grid with no
                      band puts it.
                      `h-9` matches the field row it aligns with, so the digit is
                      centred on that line rather than floating above it. */}
                  <span
                    aria-hidden
                    className="flex h-9 w-4 shrink-0 items-center text-xs font-semibold tabular-nums text-muted-foreground"
                  >
                    {i + 1}
                  </span>
                  {/* Name · DOB · Age · Alive, then Relation · Residing With Employee, then
                      Other Information on its own line (user 2026-11-25). DOB is only as
                      wide as DD/MM/YYYY, Age sits right beside it. */}
                  <div data-fam-row className="min-w-0 flex-1">
                    <FieldGrid>
                      {familyColumns.map((c, ci) => (
                        <div key={ci} data-span-all={c.header === "Other Information" || undefined}>
                          <Field label={c.header} required={c.required} size="sm">
                            {c.cell(row, i)}
                          </Field>
                        </div>
                      ))}
                    </FieldGrid>
                  </div>
                </div>
              )}
              onAdd={() => setFamily((xs) => [...xs, blankFamily(newKey())])}
              onRemove={(r) =>
                setFamily((xs) => xs.filter((x) => x.key !== r.key))
              }
              addLabel="+ Add family member"
              seedRow
            />
          ),
        };

      case "experience":
        return {
          ...base,
          done: childPayload.experience.length > 0,
          content: childrenLoading ? (
            <LoadingRows />
          ) : (
            <div className="space-y-6">
              {/* TOTAL EXPERIENCE (user 2026-11-25): years served before joining,
                  ADDED UP from the companies below whenever every row has its From
                  and To — shown, not typed. Any row without dates and it is typed,
                  as before; `submit` saves the sum in place of the typed value. */}
              <FieldGrid>
                {totalExperience(experience) ? (
                  <Field label="Total Experience" size="md">
                    <span className="flex h-9 w-full items-center border-b border-border text-sm font-medium tabular-nums">
                      {totalExperience(experience)}
                    </span>
                  </Field>
                ) : (
                  <TextField
                    label="Total Experience"
                    value={form.prior_experience}
                    onChange={(v) => set({ prior_experience: v })}
                    id="od-experience"
                    size="md"
                  />
                )}
              </FieldGrid>
              {/*
                  A ROW OF LABELLED FIELDS, NOT A TABLE LINE (client 2026-09-12:
                  "i want like this freely not in a in line box", pointing at the
                  Detail pane).

                  `forceCards` + `flatRows` is the pair `raagam-screen-layout`
                  rule 4 names, and they go together: `flatRows` is a cards-mode
                  MODIFIER, so on its own it is a silent no-op and the boxes stay.
                  Together they give ONE frame for the grid with a hairline
                  between records, rather than a bordered box per row — which the
                  client rejected separately on 2026-08-19.

                  The labels and cells are READ OFF `columns`, never retyped
                  beside it, so a new column cannot leave the header and the card
                  disagreeing. `required` is forwarded for the reason AGENTS.md
                  spells out: in cards mode `ChildGrid` renders the row itself
                  instead of wrapping each cell in a `RequiredScope`, so a column
                  that declares `required` draws the star and loses the cursor
                  hold unless the control is told as well.
                */}
              <ChildGrid<ExperienceRow>
                columns={experienceColumns}
                rows={experience}
                forceCards
                flatRows
                renderMobileRow={(row, i) => (
                  <div className="flex gap-3">
                    {/* THE ROW'S NUMBER, ON THE FIRST LINE OF ITS CONTENT (client
                        2026-09-16: "the numbering looks odd ... it should show at
                        the 1st line of the content"). It was `rowSummary`, which
                        draws a band ABOVE the fields — a whole line spent on one
                        digit. As a gutter it sits beside the first field instead,
                        and the row's ✕ goes back to the corner where a grid with no
                        band puts it.
                        `h-9` matches the field row it aligns with, so the digit is
                        centred on that line rather than floating above it. */}
                    <span
                      aria-hidden
                      className="flex h-9 w-4 shrink-0 items-center text-xs font-semibold tabular-nums text-muted-foreground"
                    >
                      {i + 1}
                    </span>
                    <FieldGrid className="min-w-0 flex-1">
                      {experienceColumns.map((c, ci) => (
                        <Field
                          key={ci}
                          label={c.header}
                          required={c.required}
                          size="sm"
                        >
                          {c.cell(row, i)}
                        </Field>
                      ))}
                    </FieldGrid>
                  </div>
                )}
                onAdd={() =>
                  setExperience((xs) => [...xs, blankExperience(newKey())])
                }
                onRemove={(r) =>
                  setExperience((xs) => xs.filter((x) => x.key !== r.key))
                }
                addLabel="+ Add experience"
                seedRow
              />
            </div>
          ),
        };

      case "reference":
        /* A CATEGORY ROW: everything it used to hold is now a child of its
           own below, so it owns no pane. `goToSection` resolves it to the
           first child, which is why `content` is never rendered. */
        return { ...base, content: null };

      case "external-refs":
        return {
          ...base,
          done: childPayload.externalRefs.length > 0,
          content: (
            <div className="space-y-6">
              {childrenLoading ? (
                <LoadingRows />
              ) : (
                <ChildGrid<ExternalRefRow>
                  columns={externalRefColumns}
                  forceCards
                  flatRows
                  renderMobileRow={(row, i) => (
                    <div className="flex gap-3">
                      {/* THE ROW'S NUMBER, ON THE FIRST LINE OF ITS CONTENT (client
                          2026-09-16: "the numbering looks odd ... it should show at
                          the 1st line of the content"). It was `rowSummary`, which
                          draws a band ABOVE the fields — a whole line spent on one
                          digit. As a gutter it sits beside the first field instead,
                          and the row's ✕ goes back to the corner where a grid with no
                          band puts it.
                          `h-9` matches the field row it aligns with, so the digit is
                          centred on that line rather than floating above it. */}
                      <span
                        aria-hidden
                        className="flex h-9 w-4 shrink-0 items-center text-xs font-semibold tabular-nums text-muted-foreground"
                      >
                        {i + 1}
                      </span>
                      {/* Name · District · Phone No., then Company Name on a second line at
                          half the width (user 2026-11-25). */}
                      <div data-contact-row="4" className="min-w-0 flex-1">
                        <FieldGrid>
                          {externalRefColumns.map((c, ci) => (
                            <div key={ci} data-span-half={c.header === "Company Name" || undefined}>
                              <Field label={c.header} required={c.required} size="sm">
                                {c.cell(row, i)}
                              </Field>
                            </div>
                          ))}
                        </FieldGrid>
                      </div>
                    </div>
                  )}
                  rows={externalRefs}
                  onAdd={() =>
                    setExternalRefs((xs) => [...xs, blankExternalRef(newKey())])
                  }
                  onRemove={(r) =>
                    setExternalRefs((xs) => xs.filter((x) => x.key !== r.key))
                  }
                  addLabel="+ Add external reference"
                  seedRow
                />
              )}
            </div>
          ),
        };

      case "emergency":
        return {
          ...base,
          done: childPayload.emergencyContacts.length > 0,
          content: (
            <div className="space-y-6">
              {childrenLoading ? (
                <LoadingRows />
              ) : (
                <ChildGrid<EmergencyRow>
                  columns={emergencyColumns}
                  forceCards
                  flatRows
                  renderMobileRow={(row, i) => (
                    <div className="flex gap-3">
                      {/* THE ROW'S NUMBER, ON THE FIRST LINE OF ITS CONTENT (client
                          2026-09-16: "the numbering looks odd ... it should show at
                          the 1st line of the content"). It was `rowSummary`, which
                          draws a band ABOVE the fields — a whole line spent on one
                          digit. As a gutter it sits beside the first field instead,
                          and the row's ✕ goes back to the corner where a grid with no
                          band puts it.
                          `h-9` matches the field row it aligns with, so the digit is
                          centred on that line rather than floating above it. */}
                      <span
                        aria-hidden
                        className="flex h-9 w-4 shrink-0 items-center text-xs font-semibold tabular-nums text-muted-foreground"
                      >
                        {i + 1}
                      </span>
                      {/* Name · Relation · Phone No. on one line (user 2026-11-25). */}
                      <div data-contact-row className="min-w-0 flex-1">
                        <FieldGrid>
                          {emergencyColumns.map((c, ci) => (
                            <Field key={ci} label={c.header} required={c.required} size="sm">
                              {c.cell(row, i)}
                            </Field>
                          ))}
                        </FieldGrid>
                      </div>
                    </div>
                  )}
                  rows={emergencyContacts}
                  onAdd={() =>
                    setEmergencyContacts((xs) => [
                      ...xs,
                      blankEmergency(newKey()),
                    ])
                  }
                  onRemove={(r) =>
                    setEmergencyContacts((xs) =>
                      xs.filter((x) => x.key !== r.key),
                    )
                  }
                  addLabel="+ Add emergency contact"
                  seedRow
                />
              )}
            </div>
          ),
        };

      case "internal-ref":
        return {
          ...base,
          done: childPayload.internalRefs.length > 0,
          content: (
            <div className="space-y-6">
              {childrenLoading ? (
                <LoadingRows />
              ) : (
                <ChildGrid<InternalRefRow>
                  columns={internalRefColumns}
                  forceCards
                  flatRows
                  renderMobileRow={(row, i) => (
                    <div className="flex gap-3">
                      {/* THE ROW'S NUMBER, ON THE FIRST LINE OF ITS CONTENT (client
                          2026-09-16: "the numbering looks odd ... it should show at
                          the 1st line of the content"). It was `rowSummary`, which
                          draws a band ABOVE the fields — a whole line spent on one
                          digit. As a gutter it sits beside the first field instead,
                          and the row's ✕ goes back to the corner where a grid with no
                          band puts it.
                          `h-9` matches the field row it aligns with, so the digit is
                          centred on that line rather than floating above it. */}
                      <span
                        aria-hidden
                        className="flex h-9 w-4 shrink-0 items-center text-xs font-semibold tabular-nums text-muted-foreground"
                      >
                        {i + 1}
                      </span>
                      <FieldGrid className="min-w-0 flex-1">
                        {internalRefColumns.map((c, ci) => (
                          <Field
                            key={ci}
                            label={c.header}
                            required={c.required}
                            size="sm"
                          >
                            {c.cell(row, i)}
                          </Field>
                        ))}
                      </FieldGrid>
                    </div>
                  )}
                  rows={internalRefs}
                  onAdd={() =>
                    setInternalRefs((xs) => [...xs, blankInternalRef(newKey())])
                  }
                  onRemove={(r) =>
                    setInternalRefs((xs) => xs.filter((x) => x.key !== r.key))
                  }
                  addLabel="+ Add internal reference"
                  seedRow
                />
              )}
            </div>
          ),
        };

      case "nomination":
        return {
          ...base,
          // The ESI/PF terms moved to Salary Registry, so this dot no longer
          // reads them — a section's "has data" light must answer for what is
          // actually in it.
          done: childPayload.nominations.length > 0,
          content: (
            <div className="space-y-6">
              <div className="space-y-2">
                {childrenLoading ? (
                  <LoadingRows />
                ) : (
                  <ChildGrid<NominationRow>
                    columns={nominationColumns}
                    forceCards
                    flatRows
                    renderMobileRow={(row, i) => (
                      <div className="flex gap-3">
                        {/* THE ROW'S NUMBER, ON THE FIRST LINE OF ITS CONTENT (client
                            2026-09-16: "the numbering looks odd ... it should show at
                            the 1st line of the content"). It was `rowSummary`, which
                            draws a band ABOVE the fields — a whole line spent on one
                            digit. As a gutter it sits beside the first field instead,
                            and the row's ✕ goes back to the corner where a grid with no
                            band puts it.
                            `h-9` matches the field row it aligns with, so the digit is
                            centred on that line rather than floating above it. */}
                        <span
                          aria-hidden
                          className="flex h-9 w-4 shrink-0 items-center text-xs font-semibold tabular-nums text-muted-foreground"
                        >
                          {i + 1}
                        </span>
                        <FieldGrid className="min-w-0 flex-1">
                          {nominationColumns.map((c, ci) => (
                            <Field
                              key={ci}
                              label={c.header}
                              required={c.required}
                              size="sm"
                            >
                              {c.cell(row, i)}
                            </Field>
                          ))}
                        </FieldGrid>
                      </div>
                    )}
                    rows={nominations}
                    onAdd={() =>
                      setNominations((xs) => [...xs, blankNomination(newKey())])
                    }
                    onRemove={(r) =>
                      setNominations((xs) => xs.filter((x) => x.key !== r.key))
                    }
                    addLabel="+ Add nomination"
                    seedRow
                  />
                )}
              </div>
            </div>
          ),
        };

      default:
        // Awaiting its field list — see the note above `sections`.
        return { ...base, content: null };
    }
  };
  const sectionsRaw: FullScreenSection[] = railSections.map((s) => {
    const sec = buildSection(s);
    /* MANAGEMENT IN NEW STAFF'S LOOK (user 2026-11-28). `data-person-page` is what turns on the
       page colours (globals.css "NEW STAFF IN COLOUR"); Employment Details runs Posting and
       Engagement as one set of fields, as New Staff's does. */
    if (mgmt) {
      // Salary Registry and Bank Details exist on Management records only, so their colours
      // (gold, cyan) live here with them rather than in globals.css beside New Staff's.
      const colours = (
        <style>{`
[data-plain-editor]:has([data-person-page]) [role="tab"][data-section-key="mgmt-salary"] { --sec: #ca8a04; }
[data-plain-editor]:has([data-person-page]) [role="tab"][data-section-key="mgmt-bank"] { --sec: #0891b2; }
[data-plain-editor]:has([role="tab"][data-section-key="mgmt-salary"][aria-selected="true"]) { --sec-on: #ca8a04; }
[data-plain-editor]:has([role="tab"][data-section-key="mgmt-bank"][aria-selected="true"]) { --sec-on: #0891b2; }`}</style>
      );
      const def = MANAGEMENT_PAGES.find((p) => p.key === s.key);
      const parts = (def?.parts ?? [s.key]).map((k) => {
        const row = ALL_PERSON_SECTIONS.find((r) => r.key === k);
        return row ? buildSection({ ...row, sub: false, groupOnly: false }) : sec;
      });
      return {
        ...sec,
        done: parts.every((x) => x.done !== false),
        content:
          parts.length > 1 ? (
            <div data-labels="short" data-merged-pane data-person-page className="@container/personpage">
              {colours}
              <div data-merged-grid>
                {parts.map((x, i) => (
                  <div key={i}>{x.content}</div>
                ))}
              </div>
            </div>
          ) : (
            <div data-labels="short" data-person-page className="@container/personpage">
              {colours}
              {/* Salary Registry / Bank Details lay out their own two columns; the person
                  page's three-across track split each of those again and crushed the fields
                  (user 2026-11-28, screenshot 121221). `data-one-col` keeps each group one
                  column (globals.css). */}
              {s.key === "mgmt-salary" || s.key === "mgmt-bank" ? (
                <div data-one-col>{sec.content}</div>
              ) : (
                sec.content
              )}
            </div>
          ),
      };
    }
    if (!mergePersonal) return sec;
    /* THE EIGHT PAGES (user 2026-11-24, the Staff Application Form order — FULL_PAGES in
       person-sections.tsx). A page draws its parts one under another. */
    const parts = pageParts(s.key as PersonSectionKey, kind).map((p) => ({
      row: p,
      sec: buildSection({ ...p, sub: false, groupOnly: false }),
    }));
    if (parts.length === 0) return sec;
    const done = parts.every((x) => x.sec.done !== false);
    // EMPLOYMENT DETAILS is ONE RUN OF FIELDS, no headings (user 2026-11-23: "remove the sub
    // headings, all in the same field") — Posting, Engagement, (Worker Terms,) Service
    // Dates, Tax and Worker Category, two across.
    if (s.key === "detail-posting") {
      return {
        ...sec,
        done,
        content: (
          <div data-labels="short" data-merged-pane data-person-page className="@container/personpage">
            <div data-merged-grid>
              {parts.map((x) => (
                <div key={x.row.key}>{x.sec.content}</div>
              ))}
            </div>
          </div>
        ),
      };
    }
    // Every other page: each part under its own small heading (Personal Information's
    // first part is the Identity block).
    // Schooling reads "Education" here (user 2026-11-24); My Profile keeps its own name.
    const titleOf = (x: (typeof parts)[number], i: number) =>
      s.key === "detail-person" && i === 0 ? "Identity" : x.row.key === "education-schooling"
        ? "Education"
        : x.row.key === "background-conduct-and-achievements"
          ? "Achievements"
          : x.row.key === "personal-physical"
            ? "Physical & Medical"
            : x.row.label;
    const body = (x: (typeof parts)[number]) => (
      <>
        {x.sec.content}
        {/* The ID proof copies sit with the identity numbers (ID Documents). */}
        {x.row.key === "documents-document-numbers" && (
          <div className="mt-3">
            <IdProofUploads
              person={editId ? `${kind}:${editId}` : null}
              dlValidUpto={form.driving_licence_valid_upto ?? null}
              pending={pendingProofs}
              onPending={setPendingProofs}
              aadhaarRequired={mergePersonal}
              onLoaded={onProofsLoaded}
              numbers={
                mergePersonal
                  ? {
                      AADHAAR: form.aadhaar_no,
                      PAN: form.pan_no,
                      RATION: form.ration_card_no,
                      DL: form.driving_licence_no,
                      VOTER: form.election_card_no,
                      PASSBOOK: form.passbook_no,
                      PASSPORT: form.passport_no,
                    }
                  : undefined
              }
              onNumber={(slot, v) =>
                set(
                  {
                    AADHAAR: { aadhaar_no: v },
                    PAN: { pan_no: v },
                    RATION: { ration_card_no: v },
                    DL: { driving_licence_no: v },
                    VOTER: { election_card_no: v },
                    PASSBOOK: { passbook_no: v },
                    PASSPORT: { passport_no: v },
                  }[slot],
                )
              }
            />
          </div>
        )}
      </>
    );
    // A LONG PAGE SHOWS ONE PART AT A TIME (user 2026-11-24: "the client does not like the
    // scrolling"). Three parts or more is a page taller than a laptop screen, so its parts
    // become tabs along the top; Tab / Enter off a tab's last field opens the next tab
    // (the Tabs primitive's content edge). Shorter pages keep their parts one under another.
    // Every page of two parts or more (user 2026-11-24: Education, Emergency & Nominee, then
    // References — "same item, but separate inside like the others").
    if (parts.length >= 2) {
      const tabKey = `${editId ?? "new"}:${s.key}`;
      // BASICS SITS IN IDENTITY (user 2026-11-24: "put the basics into the identity itself"):
      // a part listed here joins the tab before it, its fields running on after that tab's.
      // Medical joins Physical the same way (user 2026-11-24: "merge physical into medical"),
      // and Languages Known joins Identity ("languages known into identity").
      const JOIN_PREVIOUS = new Set<string>(["personal-basics", "languages", "personal-medical"]);
      const FLOW_PARTS = new Set<string>(["detail-person", "personal-basics", "personal-physical", "personal-medical"]);
      const tabGroups: { x: (typeof parts)[number]; i: number }[][] = [];
      parts.forEach((x, i) => {
        if (JOIN_PREVIOUS.has(x.row.key) && tabGroups.length) tabGroups[tabGroups.length - 1].push({ x, i });
        else tabGroups.push([{ x, i }]);
      });
      return {
        ...sec,
        done,
        content: (
          <div data-labels="short" data-person-page className="@container/personpage">
            <Tabs
              value={partTab[tabKey] ?? parts[0].row.key}
              onChange={(k) => setPartTab((t) => ({ ...t, [tabKey]: k }))}
              items={tabGroups.map((g) => ({
                key: g[0].x.row.key,
                label: titleOf(g[0].x, g[0].i),
                done: g.every((m) => m.x.sec.done === true),
                content: (
                  <div className="space-y-1">
                    {/* ONE RUN OF FIELDS, NOT ONE GRID PER PART (user 2026-11-24: "after
                        mother name it is empty, bring next line things up"). Identity's four
                        fields left two empty cells beside Mother Name before Basics began a
                        grid of its own; the field-only parts now flow on as one grid (the
                        merged grid Employment Details already uses). A list (Languages) stays
                        below it, whole. */}
                    {g.some((m) => FLOW_PARTS.has(m.x.row.key)) && (
                      <div data-merged-pane>
                        <div data-merged-grid>
                          {g
                            .filter((m) => FLOW_PARTS.has(m.x.row.key))
                            .map((m) => (
                              <div key={m.x.row.key}>{body(m.x)}</div>
                            ))}
                        </div>
                      </div>
                    )}
                    {g
                      .filter((m) => !FLOW_PARTS.has(m.x.row.key))
                      .map((m) => (
                        <div key={m.x.row.key}>{body(m.x)}</div>
                      ))}
                  </div>
                ),
              }))}
            />
          </div>
        ),
      };
    }
    return {
      ...sec,
      done,
      content: (
        <div data-labels="short" data-person-page className="@container/personpage space-y-8">
          {parts.map((x, i) => (
            <PartBlock key={x.row.key} title={titleOf(x, i)} solo={parts.length === 1}>
              {body(x)}
            </PartBlock>
          ))}
        </div>
      ),
    };
  });
  /**
   * EVERY PAGE OF THE FULL EDITOR IN A COLOURED CARD (user 2026-11-23: "like Personal
   * Info's coloured things, make the whole New Staff"). Personal Info draws its own four
   * cards; every other page gets one, its colour fixed by the section so it never shifts,
   * its fields label-on-top. My Profile and the Management form keep their plain panes.
   */
  /**
   * PLAIN PANES, LIKE MY PROFILE (user 2026-11-24: "I want the same design as Edit
   * Profile in Add New Staff"). No coloured cards: each page is the pane's own title and
   * its fields, label on the left of an underline, as the self editor draws them.
   */
  const sections: FullScreenSection[] = sectionsRaw;

  /**
   * THE LIST DIFFERS BY TWO COLUMNS, and only two.
   *
   * Staff show the monthly salary payroll computes from; a worker has none
   * (0553) and shows the wage basis instead — the rate Type and the contractor
   * they work under, which is what an operator scans this list for.
   */
  const columns: Column<PersonRow>[] = [
    {
      header: "Code",
      cell: (r) => <span className="font-mono text-xs">{r.code ?? "—"}</span>,
    },
    { header: "Name", cell: (r) => <PersonCell name={r.name} person={`${isWorker ? "worker" : "staff"}:${r.id}`} /> },
    {
      header: "Designation",
      // `designation_name` is resolved in the service — the row holds an id.
      cell: (r) => r.designation_name ?? "—",
    },
    { header: "Location", cell: (r) => r.location_name ?? "—" },
    ...(isWorker
      ? ([
          {
            header: "Type",
            cell: (r) =>
              WORKER_TYPE_LABELS[(r as WorkerRow).worker_type] ?? "—",
          },
          {
            header: "Contractor",
            cell: (r) => (r as WorkerRow).contractor_name ?? "—",
          },
        ] as Column<PersonRow>[])
      : ([
          {
            header: "Monthly Salary",
            align: "right",
            cell: (r) => (
              <span className="tabular-nums">
                {fmtMoney((r as StaffRow).monthly_salary)}
              </span>
            ),
          },
        ] as Column<PersonRow>[])),
    {
      header: "Status",
      cell: (r) => (
        <span className="inline-flex flex-wrap gap-1">
          <StatusPill tone={activeTone(r.is_active)}>
            {r.is_active ? "Active" : "Inactive"}
          </StatusPill>
          {"blocked" in r && r.blocked && (
            <StatusPill tone="danger">Blocked</StatusPill>
          )}
        </span>
      ),
    },
    rowActionsColumn((r) => (
      <RowActions
        label={r.name}
        onView={() => setViewing(r)}
        onEdit={() => openEdit(r)}
        onDelete={isWorker ? undefined : () => removeStaff(r)}
        canDelete={canDelete}
        isPending={isPending}
      />
    )),
  ];

  /**
   * THE EDITOR IS THE ROUTE'S OWN CONTENT, NOT AN OVERLAY OVER IT
   * (client 2026-09-10: "see the top it is showing the multibar, i want same
   * like this pattern in hr module", pointing at Order Entry).
   *
   * This screen used `mount="overlay"`, the default, and the layout contract
   * does name an overlay for a master edited as a MODE of its list route. What
   * that reasoning did not account for is the WORKSPACE TAB BAR: an overlay is
   * `fixed inset-0`, so it covers the app chrome — the tab strip included — and
   * opening a staff record made every other open screen disappear until the
   * record was closed. The tabs are the operator's way BETWEEN screens, so a
   * surface that hides them is one they cannot leave without first dealing with
   * what is in front of them.
   *
   * `mount="page"` is Order Entry's answer to the same shape — it is a
   * list/editor mode pair too (`if (mode === "list")` there, `showForm` here) —
   * and `garment-order-screen.tsx` carries the rest of the reasoning.
   *
   * ## THE EARLY RETURN IS WHY EVERY HOOK IN THIS COMPONENT IS ABOVE THIS LINE
   *
   * AGENTS.md ▸ "Hooks above every early return", the rule that file has now
   * recorded five times because it keeps recurring. There was no early return
   * here before today, so nothing in this component had to obey it; there is
   * one now, and a hook added below it would run on one render and be skipped
   * on the next. `npm run check:hooks` is the gate.
   */
  // MY PROFILE: the person's own record, read-only, with Edit into the
  // personal sections above. No Back — there is no list behind it.
  if (selfRow && !showForm) {
    return (
      <PersonProfileView
        key={selfRow.id}
        kind={kind}
        entity={copy.entity}
        title="My Profile"
        hideRings
        row={selfRow as unknown as Record<string, unknown> & { id: string }}
        designations={designations}
        departments={departments}
        locations={locations}
        categories={categories}
        divisions={divisions}
        banks={banks}
        loadChildren={loadMyStaffChildren}
        onEdit={() => openEdit(selfRow)}
      />
    );
  }

  if (viewing && !showForm) {
    return (
      <PersonProfileView
        key={viewing.id}
        kind={kind}
        entity={copy.entity}
        row={viewing as unknown as Record<string, unknown> & { id: string }}
        designations={designations}
        departments={departments}
        locations={locations}
        categories={categories}
        divisions={divisions}
        banks={banks}
        onBack={() => setViewing(null)}
        onEdit={() => {
          const r = viewing;
          setViewing(null);
          openEdit(r);
        }}
      />
    );
  }

  if (showForm) {
    const address = [
      form.perm_address1,
      form.perm_address2,
      form.perm_address3,
      form.perm_city,
      form.perm_district,
      [form.perm_state, form.perm_pin].filter(Boolean).join(" - "),
    ]
      .filter(Boolean)
      .join(", ");
    /**
     * THE PROFILE CARD, ONE BUILDER FOR ITS TWO PLACES (client 2026-09-30:
     * "profile last aa kaatna pothum", pointing at the phone mock-up whose
     * profile sits below everything else).
     *
     * From `xl` it is the 288px column beside the form, as approved on
     * desktop. Below `xl` that column left the form ~80px wide, so there it is
     * hidden and the SAME card opens in a sheet from the profile icon in the
     * mode line (client 2026-09-30: "simple aa oru icon profile nu, atha touch
     * panna profile view aagra mari"). One tap from any section, so the
     * mandatory photo can be added at any point — the earlier answer, the card
     * appended after the last section, put Upload at the far end of ~30.
     */
    const profileCard = (className: string) => (
      <PersonProfileAside
        entity={copy.entity}
        isEditing={!!editId}
        code={editCode}
        name={form.name}
        isActive={form.is_active}
        blocked={form.blocked}
        photoRequired={!selfRow}
        photoUrl={form.photo_url ?? null}
        onPhotoChange={(url) => set({ photo_url: url })}
        // The photo is the Admin's on a person's own record (lib/hr/self-profile.ts).
        photoLockedNote={selfRow ? "Your photo is set by the Admin." : undefined}
        photoFolder={isWorker ? "workers" : "staff"}
        designation={nameOfOption(designations, form.designation_id)}
        department={nameOfOption(departments, form.department_id)}
        location={nameOfOption(locations, form.location_id)}
        employmentType={form.employment_type ?? null}
        joinedDate={form.joined_date ?? null}
        gender={form.gender ?? null}
        dateOfBirth={form.date_of_birth ?? null}
        email={form.email ?? null}
        phone={form.perm_phone ?? null}
        address={address || null}
        bloodGroup={form.blood_group ?? null}
        className={className}
      />
    );
    return (
      // THREE COLUMNS (client 2026-09-15: "i want the left side rail back ...
      // what is left can go to the right side, so that remaining can be in
      // center"): the section rail and its pane are `MasterFullScreen`, page-
      // mounted, exactly as before; the template's profile card stands to its
      // RIGHT as `PersonProfileAside`.
      //
      // `min-h-0 flex-1` (not `h-full`) is what a page-mounted MasterFullScreen requires
      // — a definite height to divide — and the row beneath the band carries
      // `min-h-0 flex-1` for the same reason: the shell's root is `min-h-0
      // flex-1` too, so in a ROW it takes the remaining width while its height
      // is the row's, and its pane keeps scrolling inside itself with the
      // footer as its last line rather than floating over the fields.
      // `data-field-style="lines"`: underlines instead of boxes for every field
      // in this editor (client 2026-09-16) — the rule and its reasoning are in
      // globals.css. One attribute, this screen only.
      <div
        data-field-style="lines"
        // THE SAME LOOK AS MY PROFILE (user 2026-11-24): My Profile sits outside /hr and so
        // wears no skin; this marker stands the HR skin down on the rail and the field lines
        // (globals.css "PLAIN PERSON EDITOR"), so the two editors are drawn alike.
        data-plain-editor
        className="flex min-h-0 flex-1 flex-col gap-4"
      >
        {/*
          A THIN BAND, NOT A PROFILE: the profile is the column on the right
          now, so this line only says which mode the screen is in and offers
          the way out. `data-focus-region="header"` IS NOT OPTIONAL — without
          it `regionOf` (lib/focus.ts) sorts "← Back to list" as a CONTENT
          field and Tab off a section's last field lands on it.
        */}
        {/* GONE ON A WIDE SCREEN (user 2026-11-23: "this thing, remove it" — the
            "NEW STAFF — ——— ← Back to list" strip). From `xl` the profile column is on
            screen and the way out is Escape or the tab's ✕; below it the band stays,
            because it carries the Profile button and the phone's ← Back. */}
        <div
          data-focus-region="header"
          className="flex w-full flex-wrap items-center gap-x-6 gap-y-2 max-md:gap-x-2 md:items-baseline xl:hidden"
        >
          {/* ← ON THE LEFT ON A PHONE, where every phone app puts Back — the
              band is the top bar while editing there (globals.css "PHONE
              EDITOR"). From `md` the labelled button on the right is the one. */}
          <Button
            variant="ghost"
            size="sm"
            onClick={cancel}
            aria-label="Back to list"
            className="h-10 w-10 shrink-0 px-0 text-lg md:hidden"
          >
            ←
          </Button>
          <div className="flex min-w-0 shrink-0 items-baseline gap-2 max-md:shrink max-md:flex-col max-md:items-start max-md:gap-0">
            <dt className="text-[10.5px] font-semibold uppercase tracking-[.08em] text-muted-foreground">
              {selfRow ? "Edit Profile" : editId ? `Edit ${copy.entity}` : `New ${copy.entity}`}
            </dt>
            <dd className="m-0 text-sm font-semibold text-foreground max-md:max-w-full max-md:truncate">
              {(editId && form.name) || "—"}
            </dd>
          </div>
          <div
            aria-hidden
            className="h-px min-w-[2rem] flex-1 self-center bg-border max-md:min-w-0 max-md:bg-transparent"
          />
          <div className="flex shrink-0 items-center gap-3 max-md:gap-2">
            {dirty && (
              <span className="text-[11px] font-medium text-warning">
                ● Unsaved
              </span>
            )}
            {/* THE PROFILE, ONE TAP AWAY — wherever the profile column is not
                on screen (below `xl`). A dot while the mandatory photo is
                missing, so the operator knows without opening it. */}
            <Button
              variant="outline"
              onClick={() => setProfileOpen(true)}
              aria-label={
                form.photo_url ? "View profile" : "View profile - photo missing"
              }
              className="relative xl:hidden max-md:h-11 max-md:w-11 max-md:px-0"
            >
              <UserRoundIcon aria-hidden className="h-4 w-4" />
              <span className="max-md:hidden">Profile</span>
              {!form.photo_url && (
                <span
                  aria-hidden
                  className="absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-surface bg-danger"
                />
              )}
            </Button>
            {/* button-plan: exempt -- the footer uses `skip`, which swaps
                Cancel for Skip, so this is the record's only visible way out. */}
            <Button
              variant="outline"
              onClick={cancel}
              aria-label="Back to list"
              className="max-md:hidden"
            >
              ← Back to list
            </Button>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 gap-4">
          <MasterFullScreen
            ref={shellRef}
            mount="page"
            /* The rail is this person's file, not a generic list of sections
               (client 2026-09-19). It follows the record's kind, so the Worker
               screen does not call itself Staff. */
            railHeading={`${copy.entity} Info`}
            // Section names read whole (user 2026-11-20). See `wideRail`.
            wideRail
            // Phone: the sections are the shell's chip strip. The side-menu
            // drawer was tried and its trigger removed twice (client
            // 2026-09-30: first the full-width Sections bar, then the list
            // icon that replaced it), so the strip is the one way in that
            // costs no button.
            // The rail truncates at this depth, so the pane names the section
            // in full (client 2026-09-11). See `paneHeading` for why it is
            // opt-in.
            paneHeading
            open
            onClose={cancel}
            // The band above already says "New Staff" / "Edit Staff".
            modeLabel={null}
            // On a page mount the SHELL owns the reload guard
            // (`useUnsavedGuard(mount === "page" && ...)`), so it has to be
            // told. This screen still declares its own beside it — the counter
            // in `lib/reload-guard.ts` composes.
            dirty={dirty}
            sections={sections}
            footer={{
              status: dirty
                ? "Unsaved changes"
                : editId
                  ? "All changes saved"
                  : `New ${copy.lower}`,
              onCancel: cancel,
              onSave: submit,
              // Names the ENTITY — a bare "Save" could belong to any record.
              saveLabel: `Save ${copy.lower}`,
              canSave: validity.canSave && !codeDup,
              // Keeps Save clickable when blocked so it explains itself, and so
              // Ctrl+S and Enter-off-the-last-field reach the same handler.
              onBlockedSave: revealFirstProblem,
              isPending,
              // NEXT / SKIP IN PLACE OF CANCEL / SAVE until the last section
              // (client 2026-09-30). Next refuses while THIS section still has
              // a blank mandatory field (Name, Photo on Detail); Skip steps on
              // regardless, and Save on the last section still catches it.
              // Cancel can leave the footer because "Back to list" and Escape
              // stay on screen.
              stepper: true,
              skip: true,
              stepGuard: (from) =>
                validity.blocking.find((p) => p.section === from)?.message ??
                null,
              onStepBlocked: (reason) => {
                toastError(reason);
                setPartTab((t) => ({ ...t, [`${editId ?? "new"}:detail-person`]: "detail-person" }));
                const p = validity.blocking.find((b) => b.message === reason);
                if (p?.fieldId) {
                  shellRef.current?.goToSection(p.section, {
                    fieldId: p.fieldId,
                  });
                }
              },
            }}
          />

          {/* The right-hand column: from `xl` only. Below it the same card
              closes each section instead (`paneSections`). */}
          {profileCard("hidden xl:flex")}
          <Sheet
            open={profileOpen}
            onClose={() => setProfileOpen(false)}
            title="Profile"
            size="sm"
            footer={<SubSheetFooter onDone={() => setProfileOpen(false)} />}
          >
            {profileCard("w-full overflow-visible")}
          </Sheet>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* THE HEADER MOVED IN FROM `page.tsx` so this branch can own it: the edit
         branch above replaces it with an identity band, and a server component
         cannot know which mode the client is in. Order Entry keeps its own list
         header inside the screen for the same reason. */}
      <PageHeader title={copy.pageTitle} description={copy.pageDescription} />
      <div className="flex flex-wrap items-center gap-2">
        <FilterBar
          search={query}
          onSearch={setQuery}
          searchPlaceholder={`Search ${copy.lower} by code, name, designation…`}
          activeCount={activeCount}
          dateFilter={dateFilter}
          onReset={reset}
        >
          <div>
            <Label htmlFor="person-filter-status">Status</Label>
            <Select
              id="person-filter-status"
              value={filterValues.status}
              onChange={(e) => setFilter("status", e.target.value)}
            >
              <option value="">All</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </Select>
          </div>
        </FilterBar>
        <DataIoToolbar
          entityKey={copy.ioKey}
          rows={rows}
          canImport={canCreate}
          canExport={canExport}
        />
        {/* On a phone the Add button takes the rest of the wrapped row, so the
            primary action is a full thumb-width target, not a stub at the edge. */}
        <div className="ml-auto max-sm:flex-1">
          {canCreate && (
            <Button size="md" onClick={openAdd} className="max-sm:w-full">
              + Add {copy.entity}
            </Button>
          )}
        </div>
      </div>

      {/* Ticked rows ▸ Transfer to unit (user 2026-11-23). */}
      {canCreate && sel.selectedIds.length > 0 && (
        <div className="flex justify-end">
          <Button
            variant="outline"
            onClick={() =>
              setTransfer(
                rows
                  .filter((r) => sel.selectedKeys.has(r.id))
                  .map((r) => ({ id: r.id, name: r.name ?? "", locationId: (r.location_id as string | null) ?? null })),
              )
            }
          >
            Transfer {sel.selectedIds.length} to unit
          </Button>
        </div>
      )}
      {transfer && !showForm && (
        <TransferSheet
          kind={kind}
          people={transfer}
          onClose={() => setTransfer(null)}
          onDone={() => {
            setTransfer(null);
            sel.clear();
            router.refresh();
          }}
        />
      )}

      {canDelete && (
        <BulkDeleteBar
          entityKey={copy.ioKey}
          selectedIds={sel.selectedIds}
          onClear={sel.clear}
          label={copy.lower}
        />
      )}

      <DataTable
        columns={withCreatedColumns(columns, rows)}
        rows={filtered}
        getKey={(r) => r.id}
        empty={copy.empty}
        selectable={canDelete || canCreate}
        selectedKeys={sel.selectedKeys}
        onToggle={sel.toggle}
        onToggleAll={() => sel.toggleAll(filtered.map((r) => r.id))}
      />
    </div>
  );
}

/**
 * A `<Select>` over a master, which keeps the row a record ALREADY HOLDS even
 * when that row has been switched off.
 *
 * AGENTS.md ▸ "Disabled rows": a disabled master row is not offered anywhere —
 * but dropping the one already stored would show a filled field as empty and
 * blank the FK on the next save. So an inactive option is filtered out UNLESS
 * it is the current value, in which case it stays, tagged, and cannot be
 * re-picked once changed.
 */
function MasterSelect({
  id,
  options,
  value,
  onChange,
}: {
  id: string;
  options: MasterOption[];
  value: string | null;
  onChange: (next: string | null) => void;
}) {
  const shown = options.filter((o) => !o.inactive || o.id === value);
  return (
    <Select
      id={id}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value || null)}
    >
      <option value=""></option>
      {shown.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
          {o.inactive ? " (inactive)" : ""}
        </option>
      ))}
    </Select>
  );
}

/**
 * SAYS THE ROWS ARE COMING, rather than showing an empty grid.
 *
 * The child lists are fetched when a record opens, so for a moment the grids
 * genuinely hold nothing — and `seedRow` would draw a blank line, which reads
 * as "this employee has no family" rather than "still loading". An operator who
 * believed that and typed into it would have their row replaced the instant the
 * fetch landed.
 */
function LoadingRows() {
  return (
    <div className="rounded-lg border border-border px-4 py-8 text-center text-sm text-muted-foreground">
      Loading…
    </div>
  );
}

/**
 * OTHERS — GROSS LESS THE NAMED HEADS, computed and never stored.
 *
 * Legacy greys this box on both pay panels because it is arithmetic, and 0534
 * left the column out for the same reason: a stored copy and the sum can
 * disagree, and then nobody knows which is the salary.
 *
 * Read-only and `skipTab`, like every other derived value on this screen —
 * reachable with the mouse, off the typing path. A negative answer is shown as
 * typed rather than clamped: it means the heads add up to more than the gross,
 * which is a data-entry error the operator needs to SEE, not one to hide.
 */

/** A money cell — same shape everywhere, so twenty of them cannot drift. */
function MoneyField({
  id,
  label,
  value,
  onChange,
  max,
  disabled,
  size = "sm",
}: {
  id: string;
  label: string;
  value: number;
  onChange: (next: number) => void;
  /** Upper bound, for a percentage. Omit for money. */
  max?: number;
  disabled?: boolean;
  /**
   * Defaults to `sm`, the width a column of money wants — a Basic beside a DA
   * beside an HRA is the one place identical boxes are correct (LAYOUT.md §3).
   * Overridden only where the value is NOT money: `Disability %` is two digits.
   */
  size?: FieldSize;
}) {
  /**
   * A ZERO SHOWS AS AN EMPTY BOX, and the local string is what makes that
   * possible without breaking typing.
   *
   * The field used to bind straight to the number, so fifteen money boxes and a
   * percentage all opened reading `0` — the column default rendered as if
   * someone had typed it (client 2026-09-09: "why evrwhere this 0 is showing").
   *
   * Rendering `value === 0 ? "" : value` alone does NOT work: the moment the
   * operator types `0` the parent stores 0 and the digit vanishes under their
   * cursor. So the CONTROL holds the text and the FORM holds the number —
   * "" and 0 stay distinguishable on screen while the payload keeps the
   * not-null default the column wants.
   *
   * It also lets a decimal be typed: `5.` parses to 5, so the value does not
   * change, so the text is left alone and the dot survives long enough for the
   * digits after it.
   *
   * The `value !== prev` block is React's documented way to adjust state when a
   * prop changes — it re-syncs when the whole record is swapped underneath
   * (openAdd / openEdit) and is a no-op during ordinary typing.
   */
  const [text, setText] = useState(value === 0 ? "" : String(value));
  const [prev, setPrev] = useState(value);
  if (value !== prev) {
    setPrev(value);
    setText(value === 0 ? "" : String(value));
  }

  return (
    <Field label={label} size={size} htmlFor={id}>
      <Input
        id={id}
        type="number"
        min={0}
        max={max}
        step={0.01}
        // Money reads 2000.00 (user 2026-11-28); a percentage (`max` set) keeps its digits.
        decimals={max == null ? 2 : undefined}
        disabled={disabled}
        value={text}
        onChange={(e) => {
          const raw = e.target.value;
          setText(raw);
          // Blank means zero to the record — the columns are `not null default
          // 0` — while the box itself stays empty.
          onChange(raw === "" ? 0 : parseFloat(raw) || 0);
        }}
      />
    </Field>
  );
}

/**
 * A text cell whose blank is null. `caps` defaults ON, matching `Input`'s own
 * default; pass false for a value where capitals change meaning rather than
 * presentation — a phone number gains nothing, and AGENTS.md ▸ CAPITALS lists
 * the genuine carve-outs.
 */
function TextField({
  id,
  label,
  value,
  onChange,
  size = "sm",
  caps = true,
  allow,
}: {
  id: string;
  label: string;
  value: string | null;
  onChange: (next: string | null) => void;
  size?: FieldSize;
  caps?: boolean;
  /** Letters-only or digits-only as it is typed (2026-11-25); omitted = anything. */
  allow?: "letters" | "digits";
}) {
  const clean = allow === "letters" ? onlyLetters : allow === "digits" ? onlyDigits : null;
  return (
    <Field label={label} size={size} htmlFor={id}>
      <Input
        id={id}
        uppercase={caps}
        inputMode={allow === "digits" ? "numeric" : undefined}
        value={value ?? ""}
        onChange={(e) => onChange((clean ? clean(e.target.value) : e.target.value) || null)}
      />
    </Field>
  );
}

/** A date cell. `""` from a blank input becomes null, never an empty string. */
/**
 * A WHOLE-NUMBER BOX THAT STAYS BLANK WHEN UNANSWERED.
 *
 * "No children" and "not asked" are different facts and the column is nullable,
 * so an empty box sends null rather than a confident 0 — the same judgement
 * `MoneyField` makes about a zero, one step further: here even the ZERO is a
 * real answer worth distinguishing from silence.
 */
function CountField({
  label,
  value,
  onChange,
  id,
  size = "sm",
}: {
  label: string;
  value: number | null;
  onChange: (next: number | null) => void;
  id: string;
  size?: FieldSize;
}) {
  return (
    <Field label={label} size={size} htmlFor={id}>
      <Input
        id={id}
        type="number"
        min={0}
        step={1}
        value={value == null ? "" : String(value)}
        onChange={(e) =>
          onChange(e.target.value === "" ? null : Number(e.target.value))
        }
      />
    </Field>
  );
}

/** The same, for a measurement carrying decimals (height, weight). */
function DecimalField({
  label,
  value,
  onChange,
  id,
  size = "sm",
}: {
  label: string;
  value: number | null;
  onChange: (next: number | null) => void;
  id: string;
  size?: FieldSize;
}) {
  return (
    <Field label={label} size={size} htmlFor={id}>
      <Input
        id={id}
        type="number"
        min={0}
        step="0.01"
        value={value == null ? "" : String(value)}
        onChange={(e) =>
          onChange(e.target.value === "" ? null : Number(e.target.value))
        }
      />
    </Field>
  );
}

function DateField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string | null;
  onChange: (next: string | null) => void;
}) {
  return (
    <Field label={label} size="sm" htmlFor={id}>
      <Input
        id={id}
        type="date"
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value || null)}
      />
    </Field>
  );
}


function PartBlock({ title, solo, children }: { title: string; solo?: boolean; children: React.ReactNode }) {
  // The same small capitals sub-heading as Address's "Permanent Address". A page of one
  // part needs none: the pane's own title already names it.
  return (
    <section className="space-y-3">
      {!solo && <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>}
      {children}
    </section>
  );
}

