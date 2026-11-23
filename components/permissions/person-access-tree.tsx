"use client";

import { useState } from "react";
import { PermissionTree } from "@/components/permissions/permission-tree";
import type { CatalogModule } from "@/lib/permissions/screen-catalog";
import type { PermissionTree as Tree } from "@/lib/permissions/effective";
import type { ScreenBlock } from "@/lib/permissions/service";
import {
  applyPersonCells,
  catalogWithin,
  effectiveTree,
  personModel,
  treeDiff,
  type Offered,
} from "@/lib/permissions/levels";

/**
 * ONE PERSON'S ACCESS IN THE FAMILIAR EDITOR (user 2026-11-14, screenshot
 * 4179: "previously look easier"). The module rail + screen grid the app had
 * before the four-word rows, drawn over what the person can REALLY open —
 * their role(s), plus what was added for them, minus what was removed.
 *
 * An edit is a whole new tree; `treeDiff` turns it back into cells and
 * `applyPersonCells` files each one where it belongs: a role cell unticked is a
 * BLOCK (0840), anything else ticked is an EXTRA. So the stored shape, and the
 * "Changes for this person" words, are exactly what they were.
 *
 * THREE VIEWS, IN THIS ORDER (user 2026-11-16, screenshot 4210: "roles as
 * first, then has value, then … second tab"):
 *
 * `scope = "role"` (the default) shows only the screens the role(s) give (plus
 * anything the person already holds, so it can be taken away) and refuses to
 * switch on a cell beyond the role.
 *
 * `scope = "mine"` lists only what the person can open today — the modules,
 * and inside each only the PAGES they hold (user 2026-11-16: "only selected
 * modules … it shows unticked pages; show the ticked pages and access only").
 * A broad job role (ALL) with most of it taken away used to open on every
 * module and every page; now it opens on what they hold. The list is PINNED
 * when the view opens, so unticking a page does not make it vanish under the
 * cursor — it stays, unticked, until the view is opened again.
 *
 * NO "ALL MODULES" VIEW (user 2026-11-16: "all modules no need, remove it").
 * It was the way to give a module the role does not; access beyond a role now
 * means picking a role that gives it.
 */
export function PersonAccessTree({
  catalog,
  offered,
  roleTrees,
  tree,
  blocks,
  scope,
  readOnly = false,
  onChange,
}: {
  catalog: CatalogModule[];
  offered: Offered;
  /** The role(s) as currently picked. */
  roleTrees: Tree[];
  /** Their extras. */
  tree: Tree;
  /** Role cells removed for them — only those a picked role gives. */
  blocks: ScreenBlock[];
  scope: "role" | "mine";
  readOnly?: boolean;
  onChange: (next: { extras: Tree; blocks: ScreenBlock[] }) => void;
}) {
  const model = personModel(roleTrees, tree, blocks);
  const effective = effectiveTree(model.has, offered);
  // The PAGES they hold, pinned at mount — the caller keys this component by
  // scope and role, so each switch into "Their modules" re-reads them.
  const [held] = useState(
    () =>
      new Set(
        catalogWithin(catalog, offered, model.has).flatMap((cm) =>
          cm.submodules.flatMap((s) => s.screens.map((sc) => sc.key)),
        ),
      ),
  );
  const shown =
    scope === "mine"
      ? catalogWithin(catalog, offered, (sc) => held.has(sc.key))
      : catalogWithin(catalog, offered, (sc, a) => model.roleHas(sc, a) || model.has(sc, a));

  if (shown.length === 0)
    return (
      <p className="rounded-lg border border-dashed border-border px-3 py-4 text-sm text-muted-foreground">
        {scope === "mine" ? "They can open no module yet." : "This role opens no module yet — pick another job role."}
      </p>
    );

  return (
    <PermissionTree
      key={scope}
      catalog={shown}
      offered={offered}
      value={effective}
      readOnly={readOnly}
      onChange={(next) => {
        // "Role's modules" never switches on a cell the role does not give.
        const changes = treeDiff(effective, next, offered).filter(
          (c) => scope !== "role" || !c.on || model.roleHas(c.sc, c.a),
        );
        if (changes.length === 0) return;
        const res = applyPersonCells(roleTrees, tree, blocks, changes);
        onChange({ extras: res.extras, blocks: res.blocks });
      }}
    />
  );
}
