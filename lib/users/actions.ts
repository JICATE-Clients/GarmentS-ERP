"use server";

/**
 * LOGINS FROM THE HR MASTER, WITH A WELCOME EMAIL (user 2026-09-30).
 *
 *   createUserFromStaff    — "Send welcome mail" on a staff member with NO
 *                            login yet: name, email and code come from HR ▸
 *                            Staff (the `staff` table, user 2026-09-30),
 *                            a TEMPORARY password is generated, the login is
 *                            created and (with `sendWelcome`) the mail goes out.
 *   resendWelcome          — the same button on an employee who HAS a login: a
 *                            NEW temporary password, emailed again.
 *
 * THERE IS NO "NEW USER" FORM (user 2026-09-30, screenshot 3143: "only we need
 * fetch from hr master"). The Users screen lists the HR master; a login is only
 * ever made from an employee row, so a login and a person cannot disagree.
 *
 * SENDING IS A BUTTON FOR NOW ("create trigger button in ui after it we can
 * automate"). `AUTO_WELCOME_ON_CREATE` is the switch for sending on any create
 * without being asked — the hook for the automation to come.
 *   setOwnPassword         — the user's first sign-in replaces the temporary one.
 *
 * THE ADMIN NEVER TYPES A PASSWORD AND, WHEN THE MAIL GOES OUT, NEVER SEES ONE.
 * Only when email is not configured (or the send fails) is the temporary
 * password handed back — once — so the admin can pass it on; the user must
 * change it at first sign-in either way (0659 `must_change_password`).
 *
 * No `export type` here — a "use server" module that re-exports a type
 * crashes at runtime.
 */

import { randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { can, forgetAppUser, requireUser } from "@/lib/auth/server";
import { writeAudit } from "@/lib/audit";
import { sendEmail } from "@/lib/email/send";
import { welcomeEmail } from "@/lib/email/welcome";
import { mailResetLink } from "@/lib/auth/reset-link";

/** Flip to true to email the welcome mail the moment a login is created. */
const AUTO_WELCOME_ON_CREATE = false;

type Fail = { ok: false; error: string };
type Delivered = {
  ok: true;
  email: string;
  /** The login's id — set by createUserFromStaff, so a caller can go on to
   *  assign it a role (Users ▸ bulk Assign role). */
  userId?: string;
  /** The welcome mail went out. */
  emailed: boolean;
  /** Why it did not, in words for the admin. */
  emailProblem?: string;
  /** ONLY when the mail did not go out — shown once so it can be passed on. */
  tempPassword?: string;
};

/** 12 characters from a set with no look-alikes (no 0/O, 1/l/I), at least one
 *  of each class — readable from an email, strong enough for a first sign-in. */
function tempPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digit = "23456789";
  const sym = "@#$%&*";
  const all = upper + lower + digit + sym;
  const pick = (set: string) => set[randomInt(set.length)];
  const chars = [pick(upper), pick(lower), pick(digit), pick(sym)];
  while (chars.length < 12) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

async function deliver(to: string, name: string | null, password: string, resent: boolean): Promise<Omit<Delivered, "ok" | "email">> {
  const mail = welcomeEmail({ name, email: to, password, resent });
  const res = await sendEmail({ to, ...mail });
  if (res.sent) return { emailed: true };
  return {
    emailed: false,
    tempPassword: password,
    emailProblem:
      res.reason === "not_configured"
        ? "Email is not configured (RESEND_API_KEY / EMAIL_FROM), so no mail was sent."
        : `The email could not be sent (${res.detail ?? "unknown error"}).`,
  };
}

/**
 * NO WELCOME MAIL WITHOUT A ROLE AND A UNIT (user 2026-11-13: "if we invite
 * user should with role and unit"). A login that signs in holding no role sees
 * no screen, and one with no unit sees no data — inviting them is sending a
 * key to an empty room. The Users screen asks for both in its Invite sheet;
 * this is the guard behind it, so a stale tab or a bulk run is refused the
 * same way. A super admin is never mailed from here at all.
 *
 * Roles hang off the login (`user_roles.user_id`); units off the email
 * (`user_access` / `user_access_locations`, 0665).
 */
async function inviteMissing(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  email: string,
): Promise<string | null> {
  const [{ count: roles }, { data: acc }, { count: units }] = await Promise.all([
    admin.from("user_roles").select("id", { count: "exact", head: true }).eq("user_id", userId),
    admin.from("user_access").select("all_locations").eq("user_email", email).maybeSingle(),
    admin.from("user_access_locations").select("location_id", { count: "exact", head: true }).eq("user_email", email),
  ]);
  const noRole = !roles;
  const noUnit = !(acc as { all_locations?: boolean } | null)?.all_locations && !units;
  if (noRole && noUnit) return "Give them a role and a unit before sending the welcome mail.";
  if (noRole) return "Give them a role before sending the welcome mail.";
  if (noUnit) return "Give them a unit before sending the welcome mail.";
  return null;
}

export async function createUserFromStaff(input: {
  /** One of the two: the HR Staff row, or (2026-11-16) the HR Workers row. */
  staffId?: string | null;
  workerId?: string | null;
  locationId?: string | null;
  /**
   * REFUSED since 2026-11-13: a brand-new login holds no role, so mailing it
   * here would always invite an empty account. Create the login, give it a
   * role (and the email a unit), then `resendWelcome(userId, { first: true })`
   * — the Users screen's Invite sheet does exactly that.
   */
  sendWelcome?: boolean;
}): Promise<Delivered | Fail> {
  if (!(await can("system_admin", "create"))) return { ok: false, error: "Forbidden" };
  if (input.sendWelcome || AUTO_WELCOME_ON_CREATE) {
    return { ok: false, error: "Give them a role and a unit first — use Invite on the Users screen." };
  }
  // Service role, after the permission check above: `staff_read` would also
  // demand hr_payroll:view and the current unit (see app/(app)/admin/users/page.tsx).
  const admin = createAdminClient();
  const isWorker = !input.staffId && !!input.workerId;
  const place = isWorker ? "HR & Payroll ▸ People ▸ Workers" : "HR & Payroll ▸ People ▸ Staff";
  const who = isWorker ? "This worker" : "This staff member";
  const personId = input.staffId || input.workerId;
  if (!personId) return { ok: false, error: "No HR record to make a login from." };
  const { data: row, error: rowErr } = await admin
    .from(isWorker ? "workers" : "staff")
    .select("id, code, name, email, is_active, blocked, location_id")
    .eq("id", personId)
    .maybeSingle();
  if (rowErr) return { ok: false, error: rowErr.message };
  const e = row as { id: string; code: string | null; name: string | null; email: string | null; is_active: boolean | null; blocked: boolean | null; location_id: string | null } | null;
  if (!e) return { ok: false, error: `${who} no longer exists.` };
  if (e.is_active === false || e.blocked) return { ok: false, error: `${e.name ?? who} is inactive in ${place}.` };
  const email = (e.email ?? "").trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: `${e.name ?? who} has no valid email in ${place} — add it there first.` };
  }

  const { data: existing } = await admin
    .from("profiles")
    .select("id, email, employee_code")
    .or(`email.ilike.${email}${e.code ? `,employee_code.eq.${e.code}` : ""}`)
    .limit(1);
  if ((existing ?? []).length > 0) return { ok: false, error: `A login already exists for ${email}.` };

  const password = tempPassword();
  const { data: authData, error: authError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: e.name },
  });
  if (authError || !authData.user) return { ok: false, error: authError?.message ?? "Could not create the login." };

  const { error: profileError } = await admin.from("profiles").upsert(
    {
      id: authData.user.id,
      email,
      full_name: e.name,
      employee_code: e.code,
      // The staff member's own unit, unless the caller named one.
      default_location_id: input.locationId || e.location_id || null,
      is_active: true,
      is_super_admin: false,
      must_change_password: true,
    },
    { onConflict: "id" },
  );
  if (profileError) return { ok: false, error: profileError.message };

  // Never mailed here — see `sendWelcome` above. The invite mails it once a role and unit exist.
  const delivery = { emailed: false };
  await writeAudit({
    action: "user.created",
    entityType: "profile",
    entityId: authData.user.id,
    metadata: { email, [isWorker ? "worker_id" : "staff_id"]: e.id, emailed: delivery.emailed },
  });
  revalidatePath("/admin/users");
  revalidatePath("/admin/access-control");
  return { ok: true, email, userId: authData.user.id, ...delivery };
}

/**
 * BRING THE LOGIN ONTO THE HR EMAIL BEFORE MAILING IT (user 2026-10-06).
 *
 * A login is created from HR ▸ Staff with the email typed there AT THE TIME.
 * Correcting a mistyped email in HR afterwards changed only `staff.email`, and
 * this resend read the LOGIN's email — so every resend went back to the typo
 * while the Users screen (which lists the HR email) looked corrected. ST-71906
 * received seven sends at the wrong address that way.
 *
 * HR is the source (the header: "a login and a person cannot disagree"), so
 * when the staff row's email differs, the login follows it, in three steps:
 *   1. the Auth user — first, because it is the one that can refuse (the
 *      address already belongs to another login);
 *   2. the person's ACCESS — keyed by email, not by login, so it is moved by
 *      `rekey_user_email` (0687) in one transaction; skipping it would sign the
 *      person in with no units and no permissions. On failure step 1 is undone;
 *   3. `profiles.email`.
 * No staff row, or no valid email on it, leaves the login as it is.
 */
async function syncLoginEmailFromHr(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  loginEmail: string,
  employeeCode: string | null,
): Promise<{ ok: true; email: string } | Fail> {
  if (!employeeCode) return { ok: true, email: loginEmail };
  const { data: staff, error } = await admin.from("staff").select("email").eq("code", employeeCode).limit(1).maybeSingle();
  if (error) return { ok: false, error: error.message };
  const hrEmail = ((staff as { email: string | null } | null)?.email ?? "").trim().toLowerCase();
  if (!hrEmail || hrEmail === loginEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(hrEmail)) {
    return { ok: true, email: loginEmail };
  }

  const { data: taken } = await admin.from("profiles").select("id").ilike("email", hrEmail).neq("id", userId).limit(1);
  if ((taken ?? []).length > 0) {
    return { ok: false, error: `${hrEmail} (the email in HR & Payroll ▸ People ▸ Staff) already belongs to another login.` };
  }

  const { error: authErr } = await admin.auth.admin.updateUserById(userId, { email: hrEmail, email_confirm: true });
  if (authErr) return { ok: false, error: `Could not change the login to ${hrEmail}: ${authErr.message}` };

  const { error: rekeyErr } = await admin.rpc("rekey_user_email", { p_old: loginEmail, p_new: hrEmail });
  if (rekeyErr) {
    await admin.auth.admin.updateUserById(userId, { email: loginEmail, email_confirm: true });
    return { ok: false, error: `Could not move this person's access to ${hrEmail}: ${rekeyErr.message}` };
  }

  const { error: profErr } = await admin.from("profiles").update({ email: hrEmail }).eq("id", userId);
  if (profErr) return { ok: false, error: profErr.message };

  await writeAudit({
    action: "user.email_changed",
    entityType: "profile",
    entityId: userId,
    metadata: { from: loginEmail, to: hrEmail, source: "hr_staff" },
  });
  return { ok: true, email: hrEmail };
}

export async function resendWelcome(
  userId: string,
  /** `first`: this is the person's INVITE (login just made), so the mail reads as a welcome, not a resend. */
  opts: { first?: boolean } = {},
): Promise<Delivered | Fail> {
  if (!(await can("system_admin", "edit"))) return { ok: false, error: "Forbidden" };
  const admin = createAdminClient();
  const { data: prof, error } = await admin
    .from("profiles")
    .select("id, email, full_name, employee_code, is_active, is_super_admin")
    .eq("id", userId)
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  const p = prof as { id: string; email: string | null; full_name: string | null; employee_code: string | null; is_active: boolean; is_super_admin: boolean } | null;
  if (!p?.email) return { ok: false, error: "That user has no email." };
  if (!p.is_active) return { ok: false, error: "That login is deactivated." };
  if (p.is_super_admin) return { ok: false, error: "A super admin's password is not reset from here." };

  const loginEmail = p.email.trim().toLowerCase();
  const synced = await syncLoginEmailFromHr(admin, p.id, loginEmail, p.employee_code);
  if (!synced.ok) return synced;
  const email = synced.email;

  const missing = await inviteMissing(admin, p.id, email);
  if (missing) return { ok: false, error: missing };

  const password = tempPassword();
  const { error: pwErr } = await admin.auth.admin.updateUserById(p.id, { password });
  if (pwErr) return { ok: false, error: pwErr.message };
  await admin.from("profiles").update({ must_change_password: true }).eq("id", p.id);

  const delivery = await deliver(email, p.full_name, password, !opts.first);
  await writeAudit({
    action: opts.first ? "user.invited" : "user.welcome_resent",
    entityType: "profile",
    entityId: p.id,
    metadata: { email, emailed: delivery.emailed, ...(email !== loginEmail ? { previous_email: loginEmail } : {}) },
  });
  revalidatePath("/admin/users");
  return { ok: true, email, ...delivery };
}

/**
 * RESET PASSWORD — the key on a Users row (client 2026-11-19). For the person
 * who forgot their password and whose "Forgot password?" mail never arrived,
 * or who has no inbox they can reach. Two ways:
 *
 *   link — the same one-time reset mail the sign-in page sends (`mailResetLink`):
 *          the password is NOT changed until they open it and choose one.
 *   temp — the admin sets a temporary password, typed or generated, and passes
 *          it on themselves. It is never emailed and is shown only on the
 *          screen it was typed on. This is the one place the header's "the
 *          admin never types a password" gives way, deliberately: a person who
 *          cannot get email has no other way back in.
 *
 * A temp reset SIGNS THEM OUT EVERYWHERE (0871 `admin_revoke_user_sessions`),
 * because whoever was holding the old password may be holding a session too.
 * A device that is already signed in keeps working until its access token
 * expires (up to an hour) — the app checks the token locally — then it is sent
 * to sign-in. A link reset leaves sessions alone: nothing has changed yet.
 *
 * `requireChange` (on by default on the screen) sends them to Set Password at
 * their next sign-in — the 0659 gate the welcome mail already uses.
 *
 * Not for your own login (the sign-in page or My Profile), and a super admin's
 * password only by another super admin.
 */
export async function adminResetPassword(input: {
  userId: string;
  mode: "link" | "temp";
  /** temp only — what the admin typed or generated. */
  password?: string;
  requireChange?: boolean;
}): Promise<{ ok: true; mode: "link" | "temp"; email: string; signedOut: boolean } | Fail> {
  if (!(await can("system_admin", "edit"))) return { ok: false, error: "Forbidden" };
  const me = await requireUser();
  if (me.id === input.userId) {
    return { ok: false, error: "Change your own password from My Profile, or the sign-in page's Forgot password?." };
  }
  const admin = createAdminClient();
  const { data: prof, error } = await admin
    .from("profiles")
    .select("id, email, full_name, is_active, is_super_admin")
    .eq("id", input.userId)
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  const p = prof as { id: string; email: string | null; full_name: string | null; is_active: boolean; is_super_admin: boolean } | null;
  if (!p) return { ok: false, error: "That login no longer exists." };
  if (!p.is_active) return { ok: false, error: "That login is switched off — switch it on first." };
  if (p.is_super_admin && !me.realIsSuperAdmin) {
    return { ok: false, error: "Only a super admin can reset another super admin's password." };
  }
  const email = (p.email ?? "").trim().toLowerCase();

  if (input.mode === "link") {
    if (!email) return { ok: false, error: "That login has no email to send a link to — set a temporary password instead." };
    const res = await mailResetLink({ userId: p.id, email, name: p.full_name });
    if (!res.sent) {
      const why =
        res.reason === "rate_limited"
          ? "Three reset emails already went to this person in the last hour — ask them to use the latest one, or set a temporary password."
          : res.reason === "not_configured"
            ? "Email is not configured (RESEND_API_KEY / EMAIL_FROM), so no link can be sent — set a temporary password instead."
            : `The reset email could not be sent (${res.detail ?? "unknown error"}) — set a temporary password instead.`;
      return { ok: false, error: why };
    }
    await writeAudit({ action: "user.password_reset_link", entityType: "profile", entityId: p.id, metadata: { email } });
    return { ok: true, mode: "link", email, signedOut: false };
  }

  // Same strength as the sign-in screen's own rule (`setOwnPassword` below).
  const pw = input.password ?? "";
  if (pw.length < 8) return { ok: false, error: "Use at least 8 characters." };
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return { ok: false, error: "Use letters and at least one number." };

  const { error: pwErr } = await admin.auth.admin.updateUserById(p.id, { password: pw });
  if (pwErr) return { ok: false, error: pwErr.message };
  const requireChange = input.requireChange !== false;
  await admin.from("profiles").update({ must_change_password: requireChange }).eq("id", p.id);
  // Before 0871 is applied the function is missing: the password still changed,
  // and the answer says sessions were not ended rather than pretending.
  const { error: outErr } = await admin.rpc("admin_revoke_user_sessions", { p_user: p.id });

  await writeAudit({
    action: "user.password_reset",
    entityType: "profile",
    entityId: p.id,
    metadata: { email, require_change: requireChange, signed_out: !outErr },
  });
  revalidatePath("/admin/users");
  return { ok: true, mode: "temp", email, signedOut: !outErr };
}

/** The signed-in user replaces their password (and so clears the first-login gate). */
export async function setOwnPassword(input: { password: string; confirm: string }): Promise<{ ok: true } | Fail> {
  const user = await requireUser();
  const pw = input.password ?? "";
  if (pw.length < 8) return { ok: false, error: "Use at least 8 characters." };
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return { ok: false, error: "Use letters and at least one number." };
  if (pw !== input.confirm) return { ok: false, error: "The two passwords do not match." };

  const s = await createClient();
  const { error } = await s.auth.updateUser({ password: pw });
  if (error) return { ok: false, error: error.message };
  const admin = createAdminClient();
  await admin.from("profiles").update({ must_change_password: false }).eq("id", user.id);
  await forgetAppUser();
  await writeAudit({ action: "user.password_set", entityType: "profile", entityId: user.id });
  return { ok: true };
}

/**
 * THE STATUS SWITCH on the Users list — a login switched off cannot sign in.
 *
 * Two halves, because `profiles.is_active` alone only empties the user's
 * permissions (`has_permission` reads it) while still letting them sign in to
 * a screen full of refusals: the Auth user is BANNED as well, which is what
 * actually stops the sign-in. Switching back on lifts the ban.
 */
export async function setLoginActive(userId: string, active: boolean): Promise<{ ok: true } | Fail> {
  if (!(await can("system_admin", "edit"))) return { ok: false, error: "Forbidden" };
  const me = await requireUser();
  if (me.id === userId) return { ok: false, error: "You cannot switch off your own login." };
  const admin = createAdminClient();
  const { data: prof, error } = await admin
    .from("profiles")
    .select("id, email, is_super_admin")
    .eq("id", userId)
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (!prof) return { ok: false, error: "That login no longer exists." };
  if ((prof as { is_super_admin: boolean }).is_super_admin) {
    return { ok: false, error: "A super admin's login is not switched off from here." };
  }
  const { error: banErr } = await admin.auth.admin.updateUserById(userId, {
    ban_duration: active ? "none" : "876000h",
  });
  if (banErr) return { ok: false, error: banErr.message };
  const { error: upErr } = await admin.from("profiles").update({ is_active: active }).eq("id", userId);
  if (upErr) return { ok: false, error: upErr.message };
  await writeAudit({
    action: active ? "user.activated" : "user.deactivated",
    entityType: "profile",
    entityId: userId,
    metadata: { email: (prof as { email: string | null }).email },
  });
  revalidatePath("/admin/users");
  revalidatePath("/admin/access-control");
  return { ok: true };
}

/**
 * DELETE A USER — the bin on Access Control ▸ By User (user 2026-09-30:
 * "delete should remove the user login also"). Removes their personal email
 * access and their login.
 *
 * A LOGIN THAT MADE RECORDS CANNOT BE ERASED, AND THAT IS THE DATABASE BEING
 * RIGHT. ~200 tables stamp `created_by` → profiles with no cascade, so Auth's
 * delete is refused the moment the person has entered anything — and erasing
 * who made a record would be a lie in an audit column (AGENTS.md "Created
 * Date / Created User"). So the delete is tried, and when it is refused the
 * login is RETIRED instead: banned (cannot sign in), switched off, every role
 * and grant removed. The answer says which happened.
 */
export async function deleteUserLogin(userId: string): Promise<{ ok: true; retired: boolean } | Fail> {
  if (!(await can("system_admin", "delete"))) return { ok: false, error: "Forbidden" };
  const me = await requireUser();
  if (me.id === userId) return { ok: false, error: "You cannot delete your own login." };
  const admin = createAdminClient();
  const { data: prof, error } = await admin
    .from("profiles")
    .select("id, email, full_name, is_super_admin")
    .eq("id", userId)
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  const p = prof as { id: string; email: string | null; full_name: string | null; is_super_admin: boolean } | null;
  if (!p) return { ok: false, error: "That login no longer exists." };
  if (p.is_super_admin) return { ok: false, error: "A super admin's login is not deleted from here." };
  const email = p.email?.trim().toLowerCase() ?? null;

  // Personal access is keyed by EMAIL, not the login, so nothing cascades to
  // it — clear it first either way, or it would wait for the next login made
  // on that address. Direct deletes as service role: the history table keeps
  // the record of what they held.
  if (email) {
    await admin.from("user_screen_permissions").delete().eq("user_email", email);
    await admin.from("user_permissions").delete().eq("user_email", email);
    await admin.from("user_access").delete().eq("user_email", email);
  }

  const { error: delErr } = await admin.auth.admin.deleteUser(userId);
  if (!delErr) {
    await writeAudit({ action: "user.deleted", entityType: "profile", entityId: userId, metadata: { email } });
    revalidatePath("/admin/users");
    revalidatePath("/admin/access-control");
    return { ok: true, retired: false };
  }

  // Refused (the login made records): retire it instead.
  const { error: banErr } = await admin.auth.admin.updateUserById(userId, { ban_duration: "876000h" });
  if (banErr) return { ok: false, error: banErr.message };
  await admin.from("user_roles").delete().eq("user_id", userId);
  const { error: upErr } = await admin.from("profiles").update({ is_active: false }).eq("id", userId);
  if (upErr) return { ok: false, error: upErr.message };
  await writeAudit({
    action: "user.retired",
    entityType: "profile",
    entityId: userId,
    metadata: { email, reason: delErr.message },
  });
  revalidatePath("/admin/users");
  revalidatePath("/admin/access-control");
  return { ok: true, retired: true };
}
