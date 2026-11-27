/**
 * The T&A Hub's data contract — client-safe (no server imports).
 *
 * One `HubMilestone` shape for five sources that live in five different
 * places (see `service.ts` header). The screen never needs to know which
 * table a row came from except to pick its action.
 */
import type { DelayReason, HubSource, HubState } from "./engine";

export type { DelayReason, HubSource, HubState };

export interface HubMilestone {
  source: HubSource;
  /** The delay key (0938): row_uid / approval row_uid / work-flow code / step code. */
  key: string;
  /** The live row's id where one exists (order ladder, approvals) — what Done/Reopen act on. */
  rowId: string | null;
  label: string;
  /** A sub-line: "2 of 3 fabrics in", the work-flow's "done when", … */
  detail: string | null;
  planned: string | null;
  revised: string | null;
  reason: DelayReason | null;
  note: string | null;
  expected: string | null;
  actual: string | null;
  state: HubState;
  owner: string | null;
  /** Where the work behind the row is done — a link, not an action. */
  href: string | null;
  /** Done / Reopen are offered only on the order ladder (the other sources
   *  are completed by their own documents or screens). */
  canComplete: boolean;
  /** SEW only: the capacity alert. */
  capacity: { peakPct: number; days: string[]; capacity: number } | null;
}

export interface HubOrderHead {
  salesOrderId: string;
  amendmentId: string;
  reNo: string | null;
  amendmentCode: string | null;
  buyer: string | null;
  styles: string[];
  orderQty: number | null;
  deliveryDate: string | null;
  /** Where the ladder hangs off — "earlier shipment" or "delivery". */
  anchorNote: string | null;
  startDate: string | null;
  /** Working days from the first milestone to delivery. */
  leadDays: number | null;
  route: string[];
  unitName: string | null;
  /** The unit's daily sewing capacity (0938), null = not set. */
  unitCapacity: number | null;
}

export interface HubOrder {
  head: HubOrderHead;
  milestones: HubMilestone[];
  /** Sentences, never silence: a tracker that could not be read says so. */
  notes: string[];
  canEdit: boolean;
  today: string;
}

export interface HubListRow {
  salesOrderId: string;
  amendmentId: string;
  reNo: string | null;
  buyer: string | null;
  styles: string;
  orderQty: number | null;
  deliveryDate: string | null;
  next: { label: string; date: string } | null;
  overdue: number;
  dueToday: number;
  delayed: number;
  capacityPct: number | null;
  /** The order document's own — for the listing's Created Date / Created User pair. */
  created_at: string | null;
  created_by: string | null;
  created_by_name?: string | null;
}

export interface HubList {
  rows: HubListRow[];
  today: string;
  tiles: { dueToday: number; overdue: number; delayed: number; capacity: number };
  /** Sewing lines of the units the viewer can see, for the capacity sheet. */
  lines: { id: string; code: string; name: string; unit: string | null; pcsPerDay: number | null }[];
  canEditLines: boolean;
  notes: string[];
}
