/**
 * LOGINS THAT ARE NEVER MATCHED TO AN HR ▸ STAFF RECORD (user 2026-11-13, artifact
 * "Sripriya Without Photo", option B; extended 2026-11-18 from Pulse to the sidebar
 * dock and My Profile). The email / employee-code rule matched these logins to a
 * Staff record that is someone else's, so the app showed the wrong face — and My
 * Profile, which reads the same match, would have opened that person's record.
 *
 * Listed by the login's full name, case-folded; they get initials and "no profile"
 * instead. A per-person stop-gap: the general cure is a safer match rule (option A,
 * not applied) or correcting the Staff row's email / code.
 *
 * Read by BOTH matchers — `findMyStaff` (lib/hr/my-profile.ts) and `getUserPhotos`
 * (lib/comms/photos.ts) — so the dock and Pulse cannot show two different faces.
 */
const NO_STAFF_MATCH = new Set(["SRIPRIYA JICATE"]);

export function isNoStaffMatch(fullName: string | null | undefined): boolean {
  return NO_STAFF_MATCH.has((fullName ?? "").trim().replace(/\s+/g, " ").toUpperCase());
}
