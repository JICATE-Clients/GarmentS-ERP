import "server-only";
import { requirePermission, can } from "@/lib/auth/server";
import {
  getAmendments,
  getAmendmentFormData,
  getAmendmentStatusCounts,
} from "@/lib/orders/amendments/service";
import type { OrderQuickWord } from "@/lib/orders/amendments/types";
import { listMaterialBomStatus } from "@/lib/orders/material-bom-amendment/service";
import { previewOrderNumber } from "@/lib/orders/actions";
import { today } from "@/lib/calendar";
import { orderAmendmentStates, orderLocks } from "@/lib/orders/order-locks";
import { overrideEditState } from "@/lib/orders/overrides/editor-state";

/**
 * Everything `AmendmentScreen` needs, fetched once and shared by BOTH its
 * routes.
 *
 * The screen answers two doors — `/orders/garment-orders` raises a garment
 * order, `/orders/amendments` amends a saved one — and they differ by a single
 * `mode` prop. This exists so that is ALL they differ by: an eight-way
 * `Promise.all` copied into a second page is a second permission list, and the
 * copy that drifts is the one that quietly grants or refuses the wrong thing.
 *
 * `requirePermission` returns the AppUser, so the operator's home Unit costs no
 * extra query.
 */
export async function loadGarmentOrderProps(
  /**
   * The `?status=` the operator last chose, already parsed by the page
   * (`parseOrderQuickWord`). It NARROWS THE SQL — see `getAmendments` — so this
   * is the one argument here that changes which rows come back rather than
   * which extras ride along with them.
   *
   * `null` is the whole list. That is what an unrecognised value parses to, so
   * a hand-edited URL shows everything rather than nothing.
   */
  status: OrderQuickWord | null = null,
) {
  const user = await requirePermission("orders", "view");
  /* The factory date the RE No preview is asked for — see `initialOrderNoFor`. */
  const previewDate = today();

  const [rows, data, bomStatus, canCreate, canEdit, canDelete, mCreate, mEdit, initialOrderNo, locks, orderAmendments, quickCounts, overrideState] =
    await Promise.all([
      getAmendments(status),
      getAmendmentFormData(),
      // A SEPARATE call, deliberately not a new embed on `getAmendments()`.
      // That select already names 14 relationships and ONE unresolvable name
      // fails the whole query, so growing it would put the entire Garment Order
      // screen at risk to add a column. It reads `computed_basis_hash`, so no
      // BOM child rows are fetched to answer it.
      listMaterialBomStatus(),
      can("orders", "create"),
      can("orders", "edit"),
      can("orders", "delete"),
      can("masters", "create"),
      can("masters", "edit"),
      /**
       * THE RE No, FETCHED HERE SO THE BOX IS NEVER EMPTY (client 2026-08-31:
       * "why the RE number field taking to load the number — make it
       * immediately enabled in that field").
       *
       * It was a `useEffect` calling `previewOrderNumber` after mount, so the
       * field painted blank and filled in a round trip later — and TWO hops at
       * that, since the action re-checks `can("orders","create")` before its
       * RPC. On the screen where an order is raised, the first thing the
       * operator looks at is the number, and it was the last thing to arrive.
       *
       * IT COSTS NOTHING TO MOVE. This `Promise.all` already runs eight
       * requests in parallel and already holds the two inputs the preview needs
       * — the operator's home Unit (`user.defaultLocationId`, free from
       * `requirePermission`) and the date. So the number lands with the first
       * paint rather than after it, and the effect below it stays exactly as it
       * was: it re-runs when the operator CHANGES Unit or Date, which is what
       * it was always for.
       *
       * `null` FOR THE DATE, deliberately: the RPC then buckets on the
       * database's own `current_date`. The client's effect passes the BROWSER's
       * local date, and the two can differ for five and a half hours a day on a
       * UTC+5:30 business — but only across a fiscal-year boundary would that
       * change the number, and the insert trigger is the sole authority either
       * way. A preview that is right 364 days a year and re-confirmed on mount
       * beats an empty box every day of the year.
       */
      previewOrderNumber(user.defaultLocationId, previewDate),
      /* Orders locked by an approved budget (Phase 5): the list's RE Status and
         the editor's banner. Its own call, for the reason `listMaterialBomStatus`
         gives above — never a new column on `getAmendments()`'s select. */
      orderLocks(),
      /* Orders under an open Amendment Entry (0604 · 0616): the editor unlocks
         the entry's areas and the list's RE Status says "Amending". */
      orderAmendmentStates(),
      /* THE THREE FIGURES ON THE BOX, counted in the database over EVERY order
         — not over `rows`, which `status` has just narrowed. Its own three
         `count(*)` calls, no rows returned; see `getAmendmentStatusCounts`. */
      getAmendmentStatusCounts(),
      /* The caller's live permission-override keys (Phase 5, doc/email role
         system.md) — null for anyone without one, after a single RPC. */
      overrideEditState(),
    ]);

  return {
    rows,
    status,
    quickCounts,
    data,
    bomStatus,
    perms: { canCreate, canEdit, canDelete },
    defaultLocationId: user.defaultLocationId,
    initialOrderNo,
    /* WHICH UNIT AND DATE `initialOrderNo` ANSWERS FOR (2026-11-25). The
       editor's New fills Unit and Date with the same two values, so it uses
       this number instead of asking the server the identical question again
       one round trip later. Asked for `today()` — the FACTORY date, the very
       value New stamps into Date — rather than the database's own
       `current_date`, which is UTC and so a different day for 5½ hours of
       every Indian night; that was the one reason the client had to re-ask. */
    initialOrderNoFor: user.defaultLocationId ? `${user.defaultLocationId}|${previewDate}` : null,
    masterPerms: { canCreate: mCreate, canEdit: mEdit },
    orderLocks: locks.messages,
    raiseFor: locks.raiseFor,
    orderAmendments,
    overrideState,
  };
}
