"use client";

import {
  Briefcase,
  CalendarDays,
  ClipboardList,
  Clock,
  Fingerprint,
  GraduationCap,
  FileCheck,
  Contact,
  FileText,
  HeartHandshake,
  Home,
  Languages,
  PhoneCall,
  UserRound,
  Users,
  UsersRound,
  Landmark,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import type { PersonKind } from "@/lib/hr/types";

/**
 * THE PERSON RECORD'S SECTION RAIL — staff and workers both. — the list down the left of the editor.
 *
 * ## WHY THIS IS THE RAIL AND NOT THE APP SIDEBAR
 *
 * The ask was for these to hang under Staff in the sidebar (client 2026-09-07).
 * They cannot: an app-nav row carries no record. A row called "Family Details"
 * under HR would have to mean the family details of WHICH staff member — there
 * is no answer until someone has opened one. `AGENTS.md` also caps the sidebar
 * at two levels, but the record-context problem is the real one.
 *
 * The section rail IS a left-hand list and it belongs to one open record, so the
 * shape asked for exists exactly as described, one level in:
 *
 *   HR ▸ People ▸ Staff        the list, in the app sidebar
 *     └ Detail · Salary Registry · Bank Account · General ·
 *       Family Details · Work Experience · Reference · Nomination
 *
 * ## THERE IS NO "STAFF" ROW, AND THAT REVERSES A STANDING RULE
 *
 * The operator's first rail rule (`raagam-screen-layout`) is: THE SCREEN'S OWN
 * NAME IS THE FIRST RAIL ROW — a record's header fields are a section, not a
 * band above the rail. This rail had one, and the client removed it: "this staff
 * no need remove it. we can directly starts from details" (2026-09-07).
 *
 * That is a deliberate exception, not an oversight, and it is safe here for a
 * reason worth writing down: the rule exists so a screen cannot hand-roll a
 * header band of `div > Label + Input` pairs, which are invisible to
 * `useRequiredHold` — that is how "Name *" ends up a star with nothing behind
 * it. This screen has no band at all; the identity fields moved INTO Detail as
 * ordinary `Field`s, so the hold still works. If a header band ever reappears
 * above the rail, this exception is what has to be revisited.
 *
 * ## EIGHT SECTIONS
 *
 * Legacy Staff carries eight tabs and the client kept six of them — Internal
 * Verification and Increment were excluded ("no need of other two"). They are
 * absent rather than commented out: a commented-out section is a decision the
 * next reader has to make again, and it has been made.
 *
 * Salary Registry and Bank Account are NOT legacy tabs. They were asked
 * for on 2026-09-07 ("after details add two more fields which are salary
 * registry and bank account details") and sit directly after Detail, which is
 * where the client placed them.
 */
export type PersonSectionKey =
  | "detail"
  | "employment"
  | "statutory"
  | "shifts"
  | "addresses"
  | "personal"
  | "documents"
  | "education"
  | "languages"
  | "background"
  | "family"
  | "experience"
  | "reference"
  | "external-refs"
  | "emergency"
  | "internal-ref"
  | "nomination"
  | "detail-person"
  | "detail-posting"
  | "employment-engagement"
  | "employment-worker-terms-and-wages"
  | "employment-card-and-facilities"
  | "employment-service-dates"
  | "statutory-tax"
  | "statutory-worker-category"
  | "personal-basics"
  | "personal-physical"
  | "personal-medical"
  | "documents-document-numbers"
  | "documents-copies-collected"
  | "documents-licences-held"
  | "documents-verification"
  | "education-schooling"
  | "education-technical-training"
  | "background-how-they-joined"
  | "background-home-and-family"
  | "background-conduct-and-achievements"
  | "mgmt-salary"
  | "mgmt-bank";

/**
 * ONE RAIL FOR BOTH. The client asked for a worker's record to be the staff
 * record ("all other things are exactly same from staff", 2026-09-09) — only
 * the Detail tab differs, and it differs by adding fields, not sections. Two
 * copies of this list would have drifted the first time either changed.
 *
 * Read it through `personSections(kind)`, never directly: Shifts is a worker
 * row only (see there).
 */
const ALL_SECTIONS: {
  key: PersonSectionKey;
  label: string;
  icon: LucideIcon;
  /** Indented under the row above — see the four Detail sub-rows below. */
  sub?: boolean;
  /** Owns no pane — clicking it opens its first child. */
  groupOnly?: boolean;
  /** The full staff / worker editor draws it as a row of its own; My Profile and the
   *  Management short form do (see `personSections`'s `legacy`). */
  legacyOnly?: boolean;
  /** The full editor drops it: its fields now sit inside Personal Info. */
  mergedIntoPersonal?: boolean;
  /** The full editor drops it: its fields now sit on its GROUP's own page (Job & Wages,
   *  Tax & Category) — see `MERGED_GROUPS`. */
  mergedIntoGroup?: boolean;
}[] = [
  /*
   * EVERY HEADING IS A ROW (client 2026-09-22: "every heading should be in the
   * left side"). A pane that used to hold several headed groups is now a
   * group-only parent — it owns no pane, clicking it opens its first child —
   * and each heading is a child row whose pane is the flat run of fields that
   * stood under it. The rail is the only place a name appears; no pane draws a
   * heading of its own.
   *
   * ORDER IS THE NESTING: `sub` indents a row under the nearest non-sub row
   * above it, so a parent's children must follow it directly.
   */
  // PERSONAL INFO · PROFESSIONAL INFO (user 2026-11-23: "remove the name Identity, make it
  // Personal Info and Professional Info, two separate fields; in Personal Info all the
  // Person and About the Person fields go inside"). The old Identity ▸ Person / Posting
  // rows stay for My Profile and the Management short form, which keep their own shape.
  { key: "detail", label: "Identity", icon: FileText, groupOnly: true, legacyOnly: true },
  { key: "detail-person", label: "Personal Info", icon: UserRound },
  { key: "detail-posting", label: "Professional Info", icon: Briefcase },
  { key: "employment", label: "Job & Wages", icon: ClipboardList, groupOnly: true },
  // JOB & WAGES IS ONE PAGE (user 2026-11-23: "if I click Job and Wages, its sub things
  // should show in the same page, no need of sub heading"). The rows below stay for the
  // legacy shape (Management's short form keeps Engagement as a row).
  { key: "employment-engagement", label: "Engagement", icon: ClipboardList, sub: true, mergedIntoGroup: true },
  // WORKERS ONLY — filtered out for staff by `personSections`.
  { key: "employment-worker-terms-and-wages", label: "Worker Terms & Wages", icon: ClipboardList, sub: true, mergedIntoGroup: true },
  // Joining, probation, confirmation, leaving: the dates of the JOB. Date of
  // birth went to About the Person ▸ Basics, and with that "Key Dates" had no
  // reason to be a category of its own (2026-09-22).
  { key: "employment-service-dates", label: "Service Dates", icon: CalendarDays, sub: true, mergedIntoGroup: true },
  // Facilities (Hostel Category, Vehicle No, Bus No) removed — user 2026-11-23: "remove the facility completely".
  // Renamed from "Tax & Category" (user 2026-11-23: "a normal English name"): PAN / TDS,
  // then migrant, international, physically challenged, disability.
  { key: "statutory", label: "Tax & Special Status", icon: FileCheck, groupOnly: true },
  // TAX & CATEGORY IS ONE PAGE too (user 2026-11-23: "remove the sub headings, put them
  // in Tax and Category itself").
  { key: "statutory-tax", label: "Tax", icon: FileCheck, sub: true, mergedIntoGroup: true },
  { key: "statutory-worker-category", label: "Worker Category", icon: FileCheck, sub: true, mergedIntoGroup: true },
  // Dated spells, not a field on Identity — see `hr_shift_assignments` (0554).
  // WORKERS ONLY — filtered out for staff by `personSections` below.
  { key: "shifts", label: "Shift Assignment", icon: Clock },
  // Both addresses on one pane, side by side (client 2026-09-16).
  { key: "addresses", label: "Address", icon: Home },
  // MANAGEMENT STAFF ONLY (user 2026-11-21: "for these people only we can get the bank and
  // salary details here itself, not in a separate field like other"). Everyone else's pay and
  // bank are entered on People ▸ Salary Registry / Bank Details; an owner's are on the record.
  // Filtered out by `personSections` unless asked for.
  { key: "mgmt-salary", label: "Salary", icon: Wallet },
  { key: "mgmt-bank", label: "Bank", icon: Landmark },
  { key: "personal", label: "About the Person", icon: UserRound, groupOnly: true, mergedIntoPersonal: true },
  { key: "personal-basics", label: "Basics", icon: UserRound, sub: true, mergedIntoPersonal: true },
  { key: "personal-physical", label: "Physical", icon: UserRound, sub: true, mergedIntoPersonal: true },
  { key: "personal-medical", label: "Medical", icon: UserRound, sub: true, mergedIntoPersonal: true },
  { key: "documents", label: "ID & Documents", icon: Fingerprint, groupOnly: true },
  { key: "documents-document-numbers", label: "Document Numbers", icon: Fingerprint, sub: true },
  { key: "documents-copies-collected", label: "Copies Collected", icon: Fingerprint, sub: true },
  { key: "documents-licences-held", label: "Licences Held", icon: Fingerprint, sub: true },
  { key: "documents-verification", label: "Verification", icon: Fingerprint, sub: true },
  { key: "education", label: "Education & Training", icon: GraduationCap, groupOnly: true },
  { key: "education-schooling", label: "Schooling", icon: GraduationCap, sub: true },
  { key: "education-technical-training", label: "Technical Training", icon: GraduationCap, sub: true },
  { key: "languages", label: "Languages Known", icon: Languages },
  { key: "background", label: "Background", icon: ClipboardList, groupOnly: true },
  { key: "background-how-they-joined", label: "How Joined" /* user 2026-11-25: "remove they" */, icon: ClipboardList, sub: true },
  { key: "background-home-and-family", label: "Home & Family", icon: ClipboardList, sub: true },
  { key: "background-conduct-and-achievements", label: "Achievements" /* user 2026-11-25: conduct removed */, icon: ClipboardList, sub: true },
  { key: "family", label: "Family Members", icon: Users },
  { key: "experience", label: "Previous Employment", icon: Briefcase },
  { key: "reference", label: "References", icon: Contact, groupOnly: true },
  { key: "external-refs", label: "Outside References", icon: UsersRound, sub: true },
  { key: "emergency", label: "Emergency Contacts", icon: PhoneCall, sub: true },
  { key: "internal-ref", label: "Inside the Company", icon: Contact, sub: true },
  { key: "nomination", label: "Nominee", icon: HeartHandshake },

];

/**
 * THE RAIL FOR ONE KIND OF PERSON — the only way to read the list.
 *
 * Shifts is a WORKER row and not a staff one (client 2026-09-11: "remove shifts
 * for staff"). That restores the original split: a worker's record was asked for
 * as the staff record plus "some fields … like shifts and all" (2026-09-09), so
 * Shifts was always the worker's addition — it reached the staff rail only
 * because one flat array fed both screens.
 *
 * ## FILTERED HERE, NOT HIDDEN AT THE CALL SITE
 *
 * The rail and `sectionValidity` each map this list, so a screen-level `if`
 * would have to be written twice and kept in agreement — and the half that gets
 * forgotten is the validity one, where a section nobody can open still counts
 * toward what is blocking Save. One filter, both readers.
 *
 * ## `hr_shift_assignments.staff_id` STAYS
 *
 * 0554 gave the table both parents on purpose ("shifts are mostly a worker
 * thing, but a supervisor…"), with its own exclusion constraint and index on
 * the staff side. This is a change to what the SCREEN offers, not a statement
 * that a staff shift is now invalid data, so the column is left alone.
 *
 * Which makes the save side the part that had to be got right, and it is not
 * "send an empty list": `replacePersonChildren` deletes before it checks that
 * list, so an empty one would have DELETED the spells of any staff member who
 * had them, from a screen that no longer shows them. It skips the table
 * outright for staff instead.
 */
/** The rows Personal Info absorbs, in the order its pane draws them. */
/** Every section row, for a caller that builds a page from part keys (Management's pages). */
export const ALL_PERSON_SECTIONS = ALL_SECTIONS;
export type PersonSectionRow = (typeof ALL_SECTIONS)[number];
export const PERSONAL_INFO_PARTS = ALL_SECTIONS.filter((s) => s.mergedIntoPersonal && !s.groupOnly);

/** Rows the full editor drops because Professional Info now draws their fields
 *  (user 2026-11-23: "put all the Job & Wages things into Professional Info"). */
const FOLDED_INTO_PROFESSIONAL: ReadonlySet<PersonSectionKey> = new Set<PersonSectionKey>(["employment"]);

/** Groups the full editor draws as ONE page of all their children, with no sub-rows. */
export const MERGED_GROUPS: ReadonlySet<PersonSectionKey> = new Set<PersonSectionKey>(["employment", "statutory"]);

/** A merged group's children, in order (a child is the run of `sub` rows after its
 *  parent) — Worker Terms for workers only. */
export function groupParts(group: PersonSectionKey, kind: PersonKind) {
  const out: (typeof ALL_SECTIONS)[number][] = [];
  let parent: PersonSectionKey | null = null;
  for (const row of ALL_SECTIONS) {
    if (!row.sub) parent = row.key;
    else if (parent === group && row.mergedIntoGroup) out.push(row);
  }
  return out.filter((r) => kind === "worker" || r.key !== "employment-worker-terms-and-wages");
}

/**
 * THE FULL EDITOR'S EIGHT PAGES (user 2026-11-24, after Raagam_ERP_Staff_Application_
 * Form_Structure.xlsx: "I want everything in New Staff in this order, so the left side
 * bar headings will be fewer"). The order is the form's: what the applicant fills, then
 * what HR fills. Each page draws its `parts` one under another, each under its own small
 * heading — so nothing is removed, related sections only share a page. The page takes
 * its first part's key, which is what the validity rules and "go to the problem" name.
 */
export const FULL_PAGES: { key: PersonSectionKey; label: string; icon: LucideIcon; parts: PersonSectionKey[] }[] = [
  {
    key: "detail-person",
    label: "Personal Information",
    icon: UserRound,
    // Languages Known sits here (user 2026-11-24: "languages can go inside Personal Info").
    parts: ["detail-person", "personal-basics", "languages", "personal-physical", "personal-medical"],
  },
  {
    key: "documents",
    label: "ID Documents", // user 2026-11-24: "instead of Identity & Documents make it ID Documents"
    icon: Fingerprint,
    // ONE PAGE OF COPIES (user 2026-11-25, screenshot 102728: "these 3 tabs not needed
    // anymore"). Copies Collected, Licences Held and Verification were ticks about the copies
    // the cards now hold themselves; HR verifies a copy on People Documents. The parts stay
    // declared (My Profile and the legacy rail still name them) — only this page drops them.
    parts: ["documents-document-numbers"],
  },
  // ID Documents second, Address third (user 2026-11-27: "id doc should be in 2nd place and address in 3rd").
  { key: "addresses", label: "Address", icon: Home, parts: ["addresses"] },
  {
    key: "education",
    label: "Education & Training",
    icon: GraduationCap,
    parts: ["education-schooling", "education-technical-training"],
  },
  {
    key: "background",
    label: "Family Background", // user 2026-11-24
    icon: Users,
    // Family Members first, How Joined second; Home & Family is no longer asked
    // (user 2026-11-25). Its columns keep whatever they held.
    parts: ["family", "background-how-they-joined"],
  },
  // Two items, not one (user 2026-11-24: "make Employment History and References separate tabs").
  // Conduct & Awards moved here from Family Background (user 2026-11-24: "it is in an odd
  // place") — membership, achievements and disciplinary record are a work history.
  { key: "experience", label: "Employment History", icon: Briefcase, parts: ["experience", "background-conduct-and-achievements"] },
  { key: "reference", label: "References", icon: Contact, parts: ["external-refs", "internal-ref"] },
  { key: "nomination", label: "Emergency Contact & Nominee", icon: HeartHandshake, parts: ["emergency", "nomination"] },
  {
    key: "detail-posting",
    label: "Employment Details",
    icon: ClipboardList,
    parts: [
      "detail-posting",
      "employment-engagement",
      "employment-worker-terms-and-wages",
      "employment-service-dates",
      "statutory-tax",
      "statutory-worker-category",
    ],
  },
];

/**
 * MANAGEMENT STAFF'S FIVE PAGES (user 2026-11-28: "management staff also fix the ui like new
 * staff"). The owners' short form, in New Staff's shape — one coloured page per subject
 * instead of the old Identity ▸ Person / Posting rail. Employment Details carries Posting and
 * Engagement (where Employment Type is, so the record can be switched back). Salary Registry
 * and Bank Details are pages of the record for Management only (user 2026-11-28: "for only
 * management staff bring them inside") — everyone else's are the People screens.
 */
export const MANAGEMENT_PAGES: { key: PersonSectionKey; label: string; icon: LucideIcon; parts: PersonSectionKey[] }[] = [
  { key: "detail-person", label: "Personal Information", icon: UserRound, parts: ["detail-person"] },
  { key: "detail-posting", label: "Employment Details", icon: ClipboardList, parts: ["detail-posting", "employment-engagement"] },
  { key: "addresses", label: "Address", icon: Home, parts: ["addresses"] },
  { key: "mgmt-salary", label: "Salary Registry", icon: Wallet, parts: ["mgmt-salary"] },
  { key: "mgmt-bank", label: "Bank Details", icon: Landmark, parts: ["mgmt-bank"] },
];

/** A full-editor page's parts as section rows — Worker Terms for workers only. */
export function pageParts(page: PersonSectionKey, kind: PersonKind) {
  const def = FULL_PAGES.find((p) => p.key === page);
  if (!def) return [];
  return def.parts
    .filter((k) => kind === "worker" || k !== "employment-worker-terms-and-wages")
    .map((k) => ALL_SECTIONS.find((r) => r.key === k))
    .filter((r): r is (typeof ALL_SECTIONS)[number] => !!r);
}

/** Which full-editor page shows a section (a part's own key → its page). */
export function pageOf(key: PersonSectionKey): PersonSectionKey {
  return FULL_PAGES.find((p) => p.key === key || p.parts.includes(key))?.key ?? key;
}

/**
 * `legacy`: the old shape — Identity ▸ Person / Posting and About the Person as rows
 * of their own. My Profile and the Management short form ask for it; the full staff /
 * worker editor gets Personal Info and Professional Info.
 */
export function personSections(kind: PersonKind, opts?: { management?: boolean; legacy?: boolean }) {
  if (!opts?.legacy && !opts?.management) {
    const pages: (typeof ALL_SECTIONS)[number][] = FULL_PAGES.map((p) => ({ key: p.key, label: p.label, icon: p.icon }));
    if (kind === "worker") {
      const shifts = ALL_SECTIONS.find((r) => r.key === "shifts");
      if (shifts) pages.push(shifts);
    }
    return pages;
  }
  const workerOnly = new Set<PersonSectionKey>(["shifts", "employment-worker-terms-and-wages"]);
  const managementOnly = new Set<PersonSectionKey>(["mgmt-salary", "mgmt-bank"]);
  return ALL_SECTIONS.filter(
    (s) =>
      (kind === "worker" || !workerOnly.has(s.key)) &&
      (opts?.management || !managementOnly.has(s.key)) &&
      (opts?.legacy
        ? true
        : !s.legacyOnly && !s.mergedIntoPersonal && !s.mergedIntoGroup && !FOLDED_INTO_PROFESSIONAL.has(s.key)),
  ).map((s) =>
    // The full editor's merged groups are pages of their own, not groups.
    !opts?.legacy && MERGED_GROUPS.has(s.key)
      ? { ...s, groupOnly: false }
      : 
    // The legacy shape keeps the old names under Identity.
    opts?.legacy && s.key === "detail-person"
      ? { ...s, label: "Person", icon: FileText, sub: true }
      : opts?.legacy && s.key === "detail-posting"
        ? { ...s, label: "Posting", icon: FileText, sub: true }
        : s,
  );
}
