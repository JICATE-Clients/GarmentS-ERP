import { statusTone, type StatusToneOverrides } from "@/lib/ui/status-tone";
import type { StatusTone } from "@/lib/ui/tone";
import type { HubState } from "./engine";

/**
 * The hub's status words → tones. A NAMED override (AGENTS.md "Status colours
 * come from one table"), for four words whose meaning here differs from the
 * app-wide default:
 *
 * - `delayed` is a milestone with an AGREED revised date still ahead — late,
 *   but planned for; amber. One whose revised date has also passed reads
 *   `overdue` (danger) instead.
 * - `done_late` finished — amber, not red: nothing is owed any more.
 * - `due_today` / `upcoming` are open work inside the horizon — amber / blue.
 * - `pending` is not started yet (TASK_PROGRESS's meaning), `bypassed` is
 *   "not needed on this order" — both neutral.
 */
export const TA_HUB_TONES: StatusToneOverrides = {
  delayed: "warning",
  done_late: "warning",
  due_today: "warning",
  upcoming: "info",
  pending: "neutral",
  bypassed: "neutral",
};

export function hubTone(state: HubState): StatusTone {
  return statusTone(state, TA_HUB_TONES);
}

/** An open order's tabs on the hub — `?tab=`; absent or unknown = "all". */
export const HUB_TABS = ["all", "order", "fabric", "trims"] as const;
export type HubTab = (typeof HUB_TABS)[number];

export function parseHubTab(raw: string | null | undefined): HubTab {
  return (HUB_TABS as readonly string[]).includes(raw ?? "") ? (raw as HubTab) : "all";
}
