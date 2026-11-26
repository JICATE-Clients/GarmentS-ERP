"use server";

import { revalidatePath } from "next/cache";
import { can, requireUser } from "@/lib/auth/server";
import { listMyLocations } from "@/lib/auth/location";
import { createAdminClient, createClient } from "@/lib/supabase/server";

/**
 * MOVE STAFF / WORKERS BETWEEN UNITS (user 2026-11-23: "if we want to swap the staffs or
 * workers from one location to another … we need option for that").
 *
 * The person's unit (`location_id`) is read-only on the record — a person belongs to the
 * unit they were entered under (client 2026-09-16) — so this is the ONE door that changes
 * it, for one person (the record's Transfer button) or many (ticked on the list).
 *
 * WHO MAY: HR edit, and the caller must be able to open BOTH units — the one each person
 * is leaving and the one they join (`my_locations()`, the same allocation the top-bar
 * switcher offers). Without that, HR in one unit could pull people out of a unit they
 * cannot see, or push them into one they cannot.
 *
 * Service role for the write, after those checks: the unit-scoped RLS on staff / workers
 * only shows the CURRENT unit's rows, and the row is about to stop being in it. Every move
 * is logged in `hr_unit_transfers` (0854) — read-only history, shown on the record.
 */

export type TransferKind = "staff" | "worker";
type Result = { ok: true; moved: number; skipped: number } | { ok: false; error: string };

export async function transferPeople(input: {
  kind: TransferKind;
  ids: string[];
  toLocationId: string;
  effectiveDate: string;
  reason: string;
}): Promise<Result> {
  const user = await requireUser();
  if (!(await can("hr_payroll", "edit"))) return { ok: false, error: "You need HR edit access to transfer people." };

  const ids = [...new Set(input.ids.filter(Boolean))];
  const reason = input.reason.trim();
  if (!ids.length) return { ok: false, error: "Pick at least one person." };
  if (!input.toLocationId) return { ok: false, error: "Pick the unit to move them to." };
  if (!reason) return { ok: false, error: "A reason is required." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveDate)) return { ok: false, error: "Pick the transfer date." };

  const mine = new Set((await listMyLocations()).map((l) => l.id));
  if (!mine.has(input.toLocationId)) return { ok: false, error: "You are not allocated to that unit." };

  const table = input.kind === "staff" ? "staff" : "workers";
  const admin = createAdminClient();
  const { data: people, error: readErr } = await admin.from(table).select("id, name, location_id").in("id", ids);
  if (readErr) return { ok: false, error: readErr.message };
  const rows = (people ?? []) as { id: string; name: string | null; location_id: string | null }[];
  if (rows.length !== ids.length) return { ok: false, error: "Some of those people could not be found." };

  // Every unit someone is LEAVING must be one the caller may open as well.
  const leaving = rows.filter((r) => r.location_id !== input.toLocationId);
  const blocked = leaving.find((r) => !r.location_id || !mine.has(r.location_id));
  if (blocked) return { ok: false, error: `${blocked.name ?? "Someone"} is in a unit you are not allocated to.` };
  if (!leaving.length) return { ok: false, error: "They are already in that unit." };

  const moveIds = leaving.map((r) => r.id);
  const { error: upErr } = await admin.from(table).update({ location_id: input.toLocationId }).in("id", moveIds);
  if (upErr) return { ok: false, error: upErr.message };

  const col = input.kind === "staff" ? "staff_id" : "worker_id";
  const { error: logErr } = await admin.from("hr_unit_transfers").insert(
    leaving.map((r) => ({
      [col]: r.id,
      from_location_id: r.location_id,
      to_location_id: input.toLocationId,
      effective_date: input.effectiveDate,
      reason: reason.toUpperCase(),
      created_by: user.id,
    })),
  );
  // The move has happened; a missing history table (0854 not yet run) must not undo it,
  // but it must not pass silently either.
  if (logErr) return { ok: false, error: `Moved, but the history was not saved: ${logErr.message}` };

  revalidatePath(input.kind === "staff" ? "/hr/staff" : "/hr/workers");
  revalidatePath("/hr/management");
  return { ok: true, moved: moveIds.length, skipped: rows.length - moveIds.length };
}

export type TransferRow = {
  id: string;
  from: string;
  to: string;
  effectiveDate: string;
  reason: string;
  by: string | null;
};

/** One person's moves, newest first — read through the caller's own access (0854's policy). */
export async function listTransfers(kind: TransferKind, id: string): Promise<TransferRow[]> {
  const s = await createClient();
  const { data, error } = await s
    .from("hr_unit_transfers")
    .select(
      "id, effective_date, reason, created_by, from:locations!from_location_id(name), to:locations!to_location_id(name)",
    )
    .eq(kind === "staff" ? "staff_id" : "worker_id", id)
    .order("effective_date", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) return []; // table not there yet (0854) → no history, never a broken record
  const rows = (data ?? []) as unknown as {
    id: string;
    effective_date: string;
    reason: string;
    created_by: string | null;
    from: { name: string } | null;
    to: { name: string } | null;
  }[];
  // Who moved them, by name — `creator_names()` (SECURITY DEFINER, id + name only).
  const ids = [...new Set(rows.map((r) => r.created_by).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (ids.length) {
    const { data: n } = await s.rpc("creator_names", { ids });
    for (const r of (n ?? []) as { id: string; full_name: string | null }[]) if (r.full_name) names.set(r.id, r.full_name);
  }
  return rows.map((r) => ({
    id: r.id,
    from: r.from?.name ?? "—",
    to: r.to?.name ?? "—",
    effectiveDate: r.effective_date,
    reason: r.reason,
    by: r.created_by ? (names.get(r.created_by) ?? null) : null,
  }));
}

/** The units this user may move people INTO — the same list the top-bar switcher offers. */
export async function myTransferUnits(): Promise<{ id: string; name: string }[]> {
  await requireUser();
  return (await listMyLocations()).map((l) => ({ id: l.id, name: l.name }));
}
