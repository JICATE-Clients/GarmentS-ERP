import { can, requirePermission, requireUser } from "@/lib/auth/server";
import { listChannelCreators } from "@/lib/comms/channel-creators";
import { loadAccessControl } from "@/lib/permissions/service";
import { packBlocks } from "@/lib/permissions/block-pack";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui/page-header";
import UsersClient from "./users-client";

export interface ProfileRow {
  id: string;
  email: string | null;
  phone: string | null;
  full_name: string | null;
  employee_code: string | null;
  is_active: boolean;
  is_super_admin: boolean;
  /** 0659: still holding a temporary password (never signed in and chose one). */
  must_change_password: boolean;
  created_at?: string | null;
}

export interface UserRoleEntry {
  id: string;
  user_id: string;
  role_id: string;
  location_id: string | null;
  role_name: string;
}

export interface RoleOption {
  id: string;
  name: string;
  description: string | null;
}

/**
 * ONE ROW PER PERSON — HR & Payroll ▸ People ▸ Staff (the `staff` table; user 2026-09-30: "user
 * data need to fetch from hr module staff child"), joined to the login it has
 * (if any) by email or staff code (user 2026-09-30, screenshot 3143: "no need
 * create new user button … only we need fetch from hr master").
 *
 * A category marked "no ERP login" (Employee Category ▸ ERP login, 0852) keeps
 * its people off the list until they have one — guards and drivers.
 *
 * Logins that match no employee (the admin accounts, the audit test logins)
 * are listed too — their roles still have to be manageable — as rows with no
 * employee behind them.
 */
export interface UserRow {
  key: string;
  /** The HR & Payroll ▸ People ▸ Staff row behind this person; null for a login with no staff row. */
  staffId: string | null;
  /** The HR & Payroll ▸ People ▸ Workers row behind this person (2026-11-16). */
  workerId: string | null;
  /** Which tab lists them — Staff (and logins with no HR record) or Workers. */
  kind: "staff" | "worker";
  name: string | null;
  code: string | null;
  email: string | null;
  profile: ProfileRow | null;
  /** The login's creation, for the Created Date column (null = no login yet). */
  created_at: string | null;
}

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<{ user?: string }>;
}) {
  await requirePermission("system_admin", "view");
  const me = await requireUser();
  const { user: openEmail } = await searchParams;

  const supabase = await createClient();
  // STAFF IS READ WITH THE SERVICE ROLE, deliberately. `staff_read` needs
  // hr_payroll:view AND the CURRENT unit, so an administrator without payroll
  // access got an empty list — which reads as "no staff", not as a refusal —
  // and one with it saw only the unit picked in the topbar. This screen is
  // already gated on system_admin:view above, and it selects only the four
  // columns a login needs (no salary, no personal data).
  const admin = createAdminClient();

  const [
    { data: profilesData },
    { data: userRolesRaw },
    { data: rolesData },
    { data: employeesData },
    { data: noLoginCats },
    { data: flowsData },
    { data: workersData },
    access,
    canEdit,
    channelCreators,
  ] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, email, phone, full_name, employee_code, is_active, is_super_admin, must_change_password, created_at")
      .order("full_name"),
    supabase
      .from("user_roles")
      .select("id, user_id, role_id, location_id, roles(name)"),
    supabase
      .from("roles")
      .select("id, name, description")
      .order("name"),
    // Inactive / blocked staff are not listed (Disabled rows rule) — a login
    // for someone who has left is exactly what should not be creatable.
    admin
      .from("staff")
      .select("id, code, name, email, category_id")
      .eq("is_active", true)
      .or("blocked.is.null,blocked.eq.false")
      .order("name"),
    // 0852: categories whose people never sign in (guards, drivers — client
    // 2026-11-16). Before 0852 is applied the column is missing, this errors,
    // and the list is simply unfiltered — the old behaviour, never an empty one.
    admin.from("employee_categories").select("id").eq("erp_login", false),
    // 0854: which approval types the Approve tick decides — an active flow with
    // a step routed by role or named people (resolver steps, e.g. a reporting
    // manager, are not narrowed by ticks, so they are not listed).
    admin.from("approval_flows").select("workflow_key, steps").eq("is_active", true),
    // WORKERS TOO (user 2026-11-16, screenshot 4216: "set the tabs staff and
    // worker at top"). Same four columns and the same Disabled-rows rule.
    admin
      .from("workers")
      .select("id, code, name, email, category_id")
      .eq("is_active", true)
      .or("blocked.is.null,blocked.eq.false")
      .order("name"),
    // Each person's units and extra screens (2026-11-13: User Permissions
    // merged into this screen — one editor per person).
    loadAccessControl(),
    can("system_admin", "edit"),
    // 0874: who a Super Admin has allowed to create channels & sections.
    listChannelCreators(),
  ]);

  const profiles = (profilesData ?? []) as ProfileRow[];

  // Flatten the joined user_roles → roles relation.
  // PostgREST types the foreign-key join as an array even for many-to-one;
  // cast through unknown to satisfy the compiler.
  const userRoles: UserRoleEntry[] = (
    (userRolesRaw ?? []) as unknown as Array<{
      id: string;
      user_id: string;
      role_id: string;
      location_id: string | null;
      roles: { name: string } | { name: string }[] | null;
    }>
  ).map((r) => ({
    id: r.id,
    user_id: r.user_id,
    role_id: r.role_id,
    location_id: r.location_id,
    role_name: Array.isArray(r.roles)
      ? (r.roles[0]?.name ?? "Unknown")
      : (r.roles?.name ?? "Unknown"),
  }));

  const roles = (rolesData ?? []) as RoleOption[];

  const norm = (e: string | null | undefined) => e?.trim().toLowerCase() || null;
  const byEmail = new Map(profiles.filter((p) => norm(p.email)).map((p) => [norm(p.email)!, p]));
  const byCode = new Map(profiles.filter((p) => p.employee_code).map((p) => [p.employee_code!, p]));
  const claimed = new Set<string>();

  // NO LOGIN, NO ROW, FOR A CATEGORY THAT NEVER SIGNS IN (0852). Someone in
  // it who already HAS a login stays — hiding a working login is how it would
  // stop being managed.
  const noLogin = new Set(((noLoginCats ?? []) as Array<{ id: string }>).map((c) => c.id));
  const rows: UserRow[] = [];
  for (const e of (employeesData ?? []) as Array<{
    id: string;
    code: string | null;
    name: string | null;
    email: string | null;
    category_id: string | null;
  }>) {
    const em = norm(e.email);
    const p = (em ? byEmail.get(em) : undefined) ?? (e.code ? byCode.get(e.code) : undefined) ?? null;
    if (!p && e.category_id && noLogin.has(e.category_id)) continue;
    if (p) claimed.add(p.id);
    rows.push({ key: `s:${e.id}`, staffId: e.id, workerId: null, kind: "staff", name: e.name, code: e.code, email: e.email?.trim() || null, profile: p, created_at: p?.created_at ?? null });
  }
  for (const w of (workersData ?? []) as Array<{
    id: string;
    code: string | null;
    name: string | null;
    email: string | null;
    category_id: string | null;
  }>) {
    const em = norm(w.email);
    const p = (em ? byEmail.get(em) : undefined) ?? (w.code ? byCode.get(w.code) : undefined) ?? null;
    if (p && claimed.has(p.id)) continue; // already listed under Staff
    if (!p && w.category_id && noLogin.has(w.category_id)) continue;
    if (p) claimed.add(p.id);
    rows.push({ key: `w:${w.id}`, staffId: null, workerId: w.id, kind: "worker", name: w.name, code: w.code, email: w.email?.trim() || null, profile: p, created_at: p?.created_at ?? null });
  }
  for (const p of profiles) {
    if (claimed.has(p.id)) continue;
    rows.push({ key: `p:${p.id}`, staffId: null, workerId: null, kind: "staff", name: p.full_name, code: p.employee_code, email: p.email, profile: p, created_at: p.created_at ?? null });
  }
  // 0661: access given by email ahead of a login, for an address no staff row
  // or login carries — otherwise it is saved and invisible on this screen.
  const listed = new Set(rows.map((r) => norm(r.email)).filter((e): e is string => !!e));
  for (const u of access.users) {
    if (u.has_login || listed.has(u.email)) continue;
    rows.push({ key: `e:${u.email}`, staffId: null, workerId: null, kind: "staff", name: u.full_name, code: u.employee_code, email: u.email, profile: null, created_at: null });
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Users"
        description="Everyone in HR & Payroll ▸ People ▸ Staff. Send welcome mail creates their login; the pencil sets their roles, units and extra screens."
      />
      <UsersClient
        rows={rows}
        userRoles={userRoles}
        roles={roles}
        meId={me.id}
        access={{
          // Blocks travel packed (block-pack.ts): 1.2 MB as objects, the bulk of the page.
          users: access.users.map((u) => ({ ...u, blocks: [] })),
          blocks: packBlocks(access.users),
          locations: access.locations,
          offered: access.offered,
          roleTrees: Object.fromEntries(access.roles.map((r) => [r.id, r.tree])),
          channelCreators,
          viewerIsSuperAdmin: me.realIsSuperAdmin,
          approvalWorkflows: [
            ...new Set(
              ((flowsData ?? []) as Array<{ workflow_key: string; steps: unknown }>)
                .filter((f) =>
                  (Array.isArray(f.steps) ? (f.steps as Array<Record<string, unknown>>) : []).some(
                    (st) =>
                      !!st.approver_role_key ||
                      (Array.isArray(st.approver_user_ids) && st.approver_user_ids.length > 0),
                  ),
                )
                .map((f) => f.workflow_key),
            ),
          ],
        }}
        canEdit={canEdit}
        initialEmail={openEmail?.trim().toLowerCase() || null}
      />
    </div>
  );
}
