/**
 * MY PROFILE — WHAT A STAFF MEMBER MAY EDIT ON THEIR OWN RECORD.
 *
 * THEIR PERSONAL DETAILS, NOTHING THE MANAGEMENT SETS (user 2026-11-20: "only their
 * personal data they can edit, not all fixed data given by the management"). This reverses
 * 2026-11-13's "everything except the photo" and goes back to the 2026-10-01 personal-only
 * set — the photo stays the Admin's, as both of those said.
 *
 * Declared ONCE and read by both halves, so they cannot disagree:
 *  - the editor's rail shows only `SELF_SECTION_KEYS` (person-client.tsx); a group row is
 *    kept when any of its children is;
 *  - `updateMyProfile` (masters-actions.ts) writes only `SELF_COLUMNS` and the
 *    `SELF_CHILDREN` lists, whatever the browser sends. The server half is the guard; the
 *    rail is the courtesy.
 *
 * The management's, and so absent on purpose: ID No, name, posting (designation,
 * department, location, manager, joining), Job & Wages, Tax & Category, shifts, the
 * biometric ID, document numbers and copies, how they joined, conduct, previous
 * employment, references inside and outside the company, nominee, bank — and EMAIL, which
 * is not merely HR's: it is how the login finds this record (lib/auth/self-service.ts), so
 * changing it would cut the person off from their own profile.
 */

import type { PersonSectionKey } from "@/app/(app)/hr/_person/person-sections";

/** Rail rows offered on My Profile — a group row is kept when any child is. */
export const SELF_SECTION_KEYS: ReadonlySet<PersonSectionKey> = new Set<PersonSectionKey>([
  "addresses",
  "personal",
  "personal-basics",
  "personal-physical",
  "personal-medical",
  "education",
  "education-schooling",
  "education-technical-training",
  "languages",
  "background",
  "background-home-and-family",
  "family",
  "reference",
  "emergency",
]);

/**
 * MY PROFILE IS THE NEW STAFF SCREEN, LESS EMPLOYMENT DETAILS (user 2026-11-25: "edit
 * profile should be the same, except the employment details and photo, email, ID num should
 * not be editable"). This widens 2026-11-20 for the pages the person now sees: Identity
 * (name, guardian, mother), ID Documents numbers, How Joined, Achievements, Employment
 * History, References and Nominee. Still NOT here, and so never written by a self-save:
 * the ID No (`code`), the photo, the e-mail, and every Employment Details column (posting,
 * engagement, service dates, tax, worker category, wages, shifts, bank).
 */
export const SELF_COLUMNS: ReadonlySet<string> = new Set([
  // Identity (no code / photo / email)
  "name", "guardian_name", "guardian_relation", "mother_name",
  // ID Documents — the numbers on the cards
  "aadhaar_no", "pan_no", "ration_card_no", "election_card_no", "passbook_no",
  "passport_no", "passport_valid_upto", "driving_licence_no", "driving_licence_valid_upto",
  "insurance_policy_no", "uan_no",
  // How Joined, Achievements, Employment History header
  "interview_date", "through_advertisement", "through_voluntarily",
  "achievement_details", "extra_curricular", "prior_experience",
  // Address
  "perm_address1", "perm_address2", "perm_address3", "perm_city", "perm_district", "perm_state", "perm_pin", "perm_phone",
  "corr_same_as_permanent",
  "corr_address1", "corr_address2", "corr_address3", "corr_city", "corr_district", "corr_state", "corr_pin", "corr_phone",
  // About the person — basics (no email: see above)
  "date_of_birth", "stated_age", "gender", "marital_status", "mother_tongue",
  "nationality", "place_of_birth", "religion",
  // Physical
  "blood_group", "eye_sight", "height_cm", "weight_kg", "identification_mark_1", "identification_mark_2",
  // Medical
  "handicap_details", "major_operation", "operation_details", "physique_illness", "willing_donate_blood",
  // Schooling
  "qualification",
  // Home & family
  "dependants", "earning_members", "house_type", "no_of_children", "occupation",
  "only_earning_member", "properties_owned",
]);

/** Child lists a self-save may rewrite (keys of `StaffChildren`). */
export const SELF_CHILDREN = [
  "family", "emergencyContacts", "education", "technical", "languages",
  // 2026-11-25: Employment History, References, Nominee
  "experience", "externalRefs", "internalRefs", "nominations",
] as const;
