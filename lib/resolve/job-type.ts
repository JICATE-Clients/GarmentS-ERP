/**
 * Repair / IT / Complaint — the word behind `?type=` on the merged Resolve
 * screens. A plain module, NOT the `"use client"` switch beside it
 * (`components/resolve/work/job-type-switch.tsx`): the server pages call
 * `pickJobType` while rendering, and a function exported from a client file
 * is only a reference on the server — calling it throws "Attempted to call
 * pickJobType() from the server" (2026-11-26, Summary and People screens).
 */

/** `complaint` is offered only where a caller asks for it (Settings ▸ Job Types & Teams). */
export type JobType = "repair" | "it" | "complaint";

/** `?type=` off the query string, falling back to whichever side the person may open. */
export function pickJobType(raw: string | undefined, canRepair: boolean, canIt: boolean): JobType {
  if (raw === "it" && canIt) return "it";
  if (raw === "repair" && canRepair) return "repair";
  return canRepair ? "repair" : "it";
}
