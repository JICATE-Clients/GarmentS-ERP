"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { ToggleGroup } from "@/components/ui/segmented";
import { StatusPill } from "@/components/ui/status-pill";
import { Toggle } from "@/components/ui/toggle";
import { useToast } from "@/components/ui/toast";
import { PersonAccessTree } from "@/components/permissions/person-access-tree";
import { ALL_UNITS, RoleChips, UnitChips, unitsPayload } from "@/components/permissions/access-pickers";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { menuCatalog } from "@/lib/permissions/screen-catalog";
import { treeHas, type PermissionTree as Tree } from "@/lib/permissions/effective";
import {
  personChanges,
  personModel,
} from "@/lib/permissions/levels";
import { approveScreenOf } from "@/lib/approvals/approve-screen";
import { WORKFLOWS, type WorkflowKey } from "@/lib/approvals/workflows";
import { saveUserAccess } from "@/lib/permissions/actions";
import { setChannelCreator } from "@/lib/comms/channel-creator-actions";
import type { AccessLocation, AccessUser, ScreenBlock } from "@/lib/permissions/service";
import type { Action, Module } from "@/lib/auth/types";
import { assignRole, removeRole } from "@/app/(app)/admin/actions";
import type { RoleOption, UserRoleEntry, ProfileRow } from "./page";

/**
 * ONE PERSON'S ACCESS (plan approved 2026-11-14, screen C —
 * https://claude.ai/artifact/JopxLF22KNdjwGEjYzMQFt).
 *
 * LEFT: who they are and their login — email, roles, units, resend the
 * sign-in mail. RIGHT: what they can open, one row per
 * sidebar module, the module rail + screen grid (`PersonAccessTree`); only
 * Custom opens the screen boxes.
 *
 * Storage is unchanged: what the role gives and this person should not have is
 * a BLOCK (0840); what they have beyond the role is an EXTRA (their email
 * grants). The control turns a module level into exactly those, so a role
 * keeps routing approvals and alerts to them.
 *
 * The D3 "N modules differ — Save as a new role" box was removed (user
 * 2026-11-16: "this section no need"); the editor opens on Their modules
 * instead, so a broad role with most of it taken away reads plainly.
 *
 * Nothing is stored until Save; Cancel drops it all.
 * Mount with a `key` per person: state seeds from props once.
 */
export function PersonAccessSheet({
  open,
  onClose,
  origin,
  name,
  code,
  profile,
  access,
  userRoles,
  roles,
  roleTrees,
  locations,
  offered,
  approvalWorkflows,
  canEdit,
  meId,
  canCreateChannels = false,
  viewerIsSuperAdmin = false,
  onInvite,
}: {
  open: boolean;
  onClose: () => void;
  origin: DOMRect | null;
  name: string;
  code: string | null;
  profile: ProfileRow | null;
  /** The person's email access — synthesised blank when never set up; null when HR has no email. */
  access: AccessUser | null;
  userRoles: UserRoleEntry[];
  roles: RoleOption[];
  roleTrees: Record<string, Tree>;
  locations: AccessLocation[];
  offered: Partial<Record<Module, Action[]>>;
  /** 0854: approval types the Approve tick decides (page.tsx). */
  approvalWorkflows: string[];
  canEdit: boolean;
  meId: string;
  /** 0874: a Super Admin has allowed them to create channels & sections. */
  canCreateChannels?: boolean;
  /** Only a real Super Admin may flip that switch (user 2026-11-20). */
  viewerIsSuperAdmin?: boolean;
  /** Opens the invite sheet for this person (send / resend the sign-in mail). */
  onInvite: (() => void) | null;
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, start] = useTransition();
  const catalog = useMemo(() => menuCatalog(), []);

  const isMe = !!profile && profile.id === meId;
  const superAdmin = !!profile?.is_super_admin;
  const locked = !canEdit || isMe;

  // ── The draft — nothing reaches the database until Save ────────────────────
  const heldIds = useMemo(() => userRoles.map((ur) => ur.role_id), [userRoles]);
  const storedUnits = access?.access?.all_locations ? [ALL_UNITS] : (access?.access?.location_ids ?? []);
  const [roleIds, setRoleIds] = useState<string[]>(heldIds);
  const [units, setUnits] = useState<string[]>(storedUnits);
  const [active, setActive] = useState(access?.access?.is_active ?? true);
  const [tree, setTree] = useState<Tree>(access?.tree ?? {});
  const [blocks, setBlocks] = useState<ScreenBlock[]>(access?.blocks ?? []);
  /* Role's modules first (user 2026-11-16, screenshot 4210), then Their
     modules. No All modules (user 2026-11-16). */
  const [scope, setScope] = useState<ModuleScope>("role");
  /* MESSAGES ▸ CREATE CHANNELS & SECTIONS (0874, user 2026-11-20, options A +
     S1): one per-person switch, and only a Super Admin can change it. */
  const [creator, setCreator] = useState(canCreateChannels);

  const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const rolesDirty = !sameSet(roleIds, heldIds);
  const unitsDirty = !sameSet(units, storedUnits);
  const treeDirty = JSON.stringify(tree) !== JSON.stringify(access?.tree ?? {});
  const blocksKey = (b: ScreenBlock[]) => b.map((x) => `${x.screen}|${x.action}`).sort().join(",");
  const blocksDirty = blocksKey(blocks) !== blocksKey(access?.blocks ?? []);
  const extrasDirty = treeDirty || blocksDirty || active !== (access?.access?.is_active ?? true);
  const creatorDirty = creator !== canCreateChannels;
  const dirty = rolesDirty || unitsDirty || extrasDirty || creatorDirty;
  useUnsavedGuard(isPending || (open && dirty));

  const noUnit = !units.includes(ALL_UNITS) && units.length === 0;

  const pickedTrees = roleIds.map((id) => roleTrees[id] ?? {});
  /* Blocks only mean something on a cell a role they hold gives. */
  const liveBlocks = blocks.filter((b) => pickedTrees.some((t) => treeHas(t, { key: b.screen, module: b.module as Module }, b.action)));
  const changes = personChanges(pickedTrees, tree, liveBlocks, offered);
  /* WHAT LANDS IN THEIR MY APPROVALS (0854, user 2026-11-16: one screen decides
     who approves). An approval type is theirs when they hold Approve on its
     screen — read live from the draft, so ticking Approve shows it here before
     Save. Only types routed by role / named people: a reporting-manager step
     ignores ticks, so naming it would mislead. */
  const model = personModel(pickedTrees, tree, liveBlocks);
  const approvalsTheyGet = approvalWorkflows
    .filter((k) => {
      const sc = approveScreenOf(k);
      return !!sc && model.has({ key: sc.key, module: sc.module }, "approve");
    })
    .map((k) => WORKFLOWS[k as WorkflowKey]?.label ?? k)
    .sort();

  function save() {
    if (access && !superAdmin && active && noUnit) {
      toastError("Unit is required — tick at least one unit.");
      return;
    }
    start(async () => {
      if (profile && rolesDirty) {
        for (const id of roleIds.filter((id) => !heldIds.includes(id))) {
          const r = await assignRole(profile.id, id, null);
          if (!r.ok) return toastError(r.error);
        }
        for (const ur of userRoles.filter((ur) => !roleIds.includes(ur.role_id))) {
          const r = await removeRole(ur.id);
          if (!r.ok) return toastError(r.error);
        }
      }
      if (access && (unitsDirty || extrasDirty)) {
        const res = await saveUserAccess({
          email: access.email,
          active,
          note: access.access?.note ?? null,
          tree,
          locations: unitsPayload(units),
          blocks: liveBlocks,
        });
        if (!res.ok) return toastError(res.error);
      }
      if (profile && creatorDirty) {
        const r = await setChannelCreator(profile.id, creator);
        if (!r.ok) return toastError(r.error);
      }
      success(`Access saved for ${name}`);
      onClose();
      router.refresh();
    });
  }

  const loginPill = !profile ? (
    <StatusPill tone="neutral">Not invited</StatusPill>
  ) : !profile.is_active ? (
    <StatusPill tone="neutral">Login switched off</StatusPill>
  ) : profile.must_change_password ? (
    <StatusPill tone="warning">Invited · temporary password</StatusPill>
  ) : (
    <StatusPill tone="success">Active</StatusPill>
  );

  return (
    <Sheet
      open={open}
      onClose={onClose}
      origin={origin}
      title={`Access · ${name}`}
      footer={
        <>
          <Button variant="outline" size="md" onClick={onClose}>{superAdmin || locked ? "Close" : "Cancel"}</Button>
          {!superAdmin && (
            <Button size="md" disabled={isPending || locked || !dirty} onClick={save}>
              {isPending ? "Saving…" : "Save"}
            </Button>
          )}
        </>
      }
    >
      {/* 68rem: side panel 16rem + module rows (name + the four-word control). */}
      <div className="mx-auto grid max-w-[68rem] gap-5 lg:grid-cols-[16rem_minmax(0,1fr)]">
        {/* ── LEFT: the person and their login ─────────────────────────── */}
        <aside className="space-y-4 rounded-lg border border-border bg-surface p-4 text-sm lg:self-start">
          <div className="space-y-1">
            <p className="font-semibold text-foreground">{name}</p>
            {code && <p className="font-mono text-xs text-muted-foreground">{code}</p>}
            {access?.email && <p className="break-all text-muted-foreground">{access.email}</p>}
            <div>{loginPill}</div>
          </div>

          {isMe && <p className="text-warning">Your own access is set by another administrator.</p>}

          {superAdmin ? (
            <p className="text-muted-foreground">Super admin — every module, every screen and every unit.</p>
          ) : (
            <>
              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Job role</p>
                {!profile ? (
                  <p className="text-muted-foreground">Given with the invite.</p>
                ) : (
                  <RoleChips id="pa-add-role" roles={roles} value={roleIds} onChange={setRoleIds} readOnly={locked} />
                )}
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Units <span className="text-danger">*</span>
                </p>
                {!access ? (
                  <p className="text-muted-foreground">No email in HR &amp; Payroll ▸ People ▸ Staff — add one there first.</p>
                ) : (
                  <UnitChips locations={locations} value={units} onChange={setUnits} readOnly={locked} />
                )}
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Messages</p>
                {!profile ? (
                  <p className="text-muted-foreground">Can be allowed to create channels once they have a login.</p>
                ) : (
                  <>
                    <Toggle
                      label="Can create channels & sections"
                      checked={creator}
                      onChange={setCreator}
                      disabled={locked || !viewerIsSuperAdmin || isPending}
                    />
                    {!viewerIsSuperAdmin && <p className="text-xs text-muted-foreground">Only a Super Admin can change this.</p>}
                  </>
                )}
              </div>
            </>
          )}

          {!superAdmin && !locked && (
            <div className="flex flex-col items-start gap-1 border-t border-border pt-3">
              {onInvite && (
                <button type="button" onClick={onInvite} className="text-primary underline-offset-2 hover:underline">
                  {profile ? "Resend sign-in mail" : "Invite — send sign-in mail"}
                </button>
              )}
              {/* NO "Switch login off / on" HERE (user 2026-11-16: "already we
                  have active inactive, why this duplicated, remove it"). The
                  listing's Login switch is the one place, Invited rows included. */}
            </div>
          )}
        </aside>

        {/* ── RIGHT: what they can open ────────────────────────────────── */}
        {!superAdmin && (
          <section className="min-w-0 space-y-3" aria-label="What they can open">
            <h3 className="text-sm font-semibold text-foreground">What they can open</h3>

            {!access && (
              <p className="text-sm text-muted-foreground">Changes for one person need an email in HR &amp; Payroll ▸ People ▸ Staff. Their role still applies.</p>
            )}

            {/* NO SUMMARY LINE HERE (user 2026-11-16): neither the "N modules
                differ — Save as a new role" box nor "Changed for this person: …
                · Back to the role only". The tree below is the whole answer. */}
            {access && (
              <p className="text-sm">
                <span className="text-muted-foreground">My Approvals: </span>
                {approvalsTheyGet.length ? (
                  <span className="text-foreground">{approvalsTheyGet.join(" · ")}</span>
                ) : (
                  <span className="text-muted-foreground">none — tick Approve on a screen to send its approvals here</span>
                )}
              </p>
            )}

            {/* ROLE'S MODULES · THEIR MODULES (user 2026-11-16, screenshot 4210:
                "roles as first, then has value … second tab"). Opens on what the
                job role gives; Their modules is only what this person can open
                today. "All modules" was removed the same day ("no need"). */}
            {!locked && access && (roleIds.length > 0 || changes.total > 0) && <ToggleGroup<ModuleScope>
                label="Modules shown"
                value={scope}
                onChange={setScope}
                options={[
                  { value: "role", label: "Role's modules" },
                  { value: "mine", label: "Their modules" },
                ]}
              />}
            {roleIds.length === 0 && changes.total === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-3 py-4 text-sm text-muted-foreground">
                {profile
                  ? "Pick a job role on the left."
                  : "No job role yet — it is given with the invite."}
              </p>
            ) : (
            <PersonAccessTree
              // Re-pins "Their modules" when the view or the picked role changes.
              key={`${scope}|${roleIds.join(",")}`}
              catalog={catalog}
              offered={offered}
              roleTrees={pickedTrees}
              tree={tree}
              blocks={liveBlocks}
              scope={scope}
              readOnly={locked || !access}
              onChange={(next) => {
                setTree(next.extras);
                setBlocks(next.blocks);
                setActive(true);
              }}
            />
            )}
          </section>
        )}
      </div>
    </Sheet>
  );
}

type ModuleScope = "role" | "mine";
