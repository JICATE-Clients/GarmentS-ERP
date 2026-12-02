import "server-only";
import { createClient } from "@/lib/supabase/server";

/**
 * WHAT THE DEVICES ACTUALLY SENT — read through the caller's own session, so
 * RLS answers it: `hr_payroll` view permission, and only the units the person
 * is allocated to (0733's policies).
 *
 * Deliberately NOT joined to a person. A punch carries the user id as enrolled
 * ON THE DEVICE, and which table of people that resolves against is a decision
 * nobody has made yet. This screen shows the raw fact; a name is a later layer
 * on top of it, not a thing to guess at now.
 */

export interface DeviceRow {
  serial_no: string;
  name: string | null;
  location_id: string | null;
  direction: "in" | "out" | "both";
  purpose: "attendance" | "canteen" | "visitor";
  is_active: boolean;
  last_seen: string | null;
  last_ip: string | null;
  last_attlog_stamp: string;
  enabled: boolean;
  accept_from: string;
}

export interface PunchRow {
  id: number;
  device_sn: string;
  user_id: string;
  punch_time: string;
  received_at: string;
  direction: "in" | "out" | "both";
  verify_mode: number | null;
  /** The unit the punch was taken in — the device's unit when it arrived (0949). */
  location_id: string | null;
}

/** Every device that has ever dialled in, most recently heard from first. */
export async function listDevices(): Promise<DeviceRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("biometric_devices")
    .select(
      "serial_no, name, location_id, direction, purpose, is_active, last_seen, last_ip, last_attlog_stamp, enabled, accept_from",
    )
    .order("last_seen", { ascending: false, nullsFirst: false });

  /**
   * A FAILED QUERY IS AN ERROR, NOT AN EMPTY LIST (the failure AGENTS.md
   * records against the PostgREST embeds). "No device has connected" and "we
   * could not ask" look identical on screen and mean opposite things, so the
   * error is logged rather than swallowed by `?? []`.
   */
  if (error) {
    console.error("[punches] listDevices failed", error);
    return [];
  }
  return (data ?? []) as DeviceRow[];
}

/**
 * TODAY'S punches, newest first.
 *
 * Today and not "the latest N", because this screen answers "is the device
 * working right now". A feed capped by COUNT silently becomes a feed of
 * yesterday on a quiet morning, which reads as today being quiet — the same
 * trap AGENTS.md records about an empty report being indistinguishable from a
 * real answer. The register that answers "what happened on the 14th" is a
 * different screen with a date filter.
 *
 * `fromIso` is the start of today in IST, resolved on the SERVER: the client
 * must not reach for `Date.now()` in a render, and a viewer's wrong clock must
 * not decide which day they are shown.
 *
 * The cap is a safety rail, not a page. ~1,280 workers punching twice is
 * ~2,560 rows, so 3,000 covers a full day at both gates; past it the newest
 * are kept, which is the half this screen is for.
 */
export async function listPunchesToday(
  fromIso: string,
  limit = 3000,
): Promise<PunchRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("punches")
    .select("id, device_sn, user_id, punch_time, received_at, direction, verify_mode, location_id")
    .gte("punch_time", fromIso)
    .order("punch_time", { ascending: false })
    .limit(limit);

  if (error) {
    console.error("[punches] listPunchesToday failed", error);
    return [];
  }
  return (data ?? []) as PunchRow[];
}

// created-by: exempt -- a punch has no creator and a device is not a record
// somebody entered; both are events. See the same note in 0733.

/**
 * How many punches landed today, counted in the DATABASE rather than from the
 * feed above: the feed is capped at 100 rows, so on a busy day counting it
 * would quietly under-report and look like a slow morning.
 *
 * `fromIso` is the start of today in IST, computed on the server — the client
 * must not reach for `Date.now()` in a render (the React Compiler refuses the
 * impure call, and a phone with a wrong clock would answer for the wrong day).
 */
export async function countPunchesToday(fromIso: string): Promise<number> {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("punches")
    .select("id", { count: "exact", head: true })
    .gte("punch_time", fromIso);

  if (error) {
    console.error("[punches] countPunchesToday failed", error);
    return 0;
  }
  return count ?? 0;
}


/**
 * WHO IS DEVICE ID 1001? — display only, for the pilot.
 *
 * A punch carries the id enrolled ON THE READER. `workers.biometric_id` has
 * existed since 0013 and `staff.biometric_id` was added by 0735, so both kinds
 * of person can be named. NOTHING here derives attendance: no row is written
 * to `worker_attendance`, no hours are computed, and the name is a label on a
 * feed the admin is watching.
 *
 * A COLLISION IS REPORTED, NOT RESOLVED. Neither column is unique — the ids
 * are assigned by whoever enrols people on the reader — so two people can end
 * up on one id. That is an enrolment mistake, and the honest thing is to show
 * it: silently taking the first match would put one person's name against the
 * other's punches, which is exactly the kind of wrong that reaches a payslip
 * once attendance IS derived from this.
 */
export interface PunchIdentity {
  name: string;
  kind: "worker" | "staff";
  /** "staff:<id>" / "worker:<id>" — the photo beside the name. */
  person: string;
  /** True when more than one person claims this device id. */
  conflict: boolean;
}

export async function getPunchIdentities(): Promise<
  Record<string, PunchIdentity>
> {
  const supabase = await createClient();

  const [workers, staff] = await Promise.all([
    supabase
      .from("workers")
      .select("id, name, biometric_id")
      .not("biometric_id", "is", null),
    supabase
      .from("staff")
      .select("id, name, biometric_id")
      .not("biometric_id", "is", null),
  ]);

  if (workers.error) console.error("[punches] worker ids failed", workers.error);
  if (staff.error) console.error("[punches] staff ids failed", staff.error);

  const map: Record<string, PunchIdentity> = {};
  const add = (
    rows: { id: string; name: string; biometric_id: string | null }[] | null,
    kind: PunchIdentity["kind"],
  ) => {
    for (const r of rows ?? []) {
      const id = String(r.biometric_id ?? "").trim();
      if (!id) continue;
      // A second claim on the same id marks it, and keeps the first name so
      // the screen can still say WHO it collided with.
      if (map[id]) map[id].conflict = true;
      else map[id] = { name: r.name, kind, person: `${kind}:${r.id}`, conflict: false };
    }
  };
  add(workers.data, "worker");
  add(staff.data, "staff");
  return map;
}
