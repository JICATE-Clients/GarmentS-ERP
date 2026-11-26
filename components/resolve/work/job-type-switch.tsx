"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { ToggleGroup } from "@/components/ui/segmented";

/** `complaint` is offered only where a caller asks for it (Settings ▸ Job Types & Teams). */
export type JobType = "repair" | "it" | "complaint";

/** `?type=` off the query string, falling back to whichever side the person may open. */
export function pickJobType(raw: string | undefined, canRepair: boolean, canIt: boolean): JobType {
  if (raw === "it" && canIt) return "it";
  if (raw === "repair" && canRepair) return "repair";
  return canRepair ? "repair" : "it";
}

/**
 * Repair / IT on a merged Resolve screen (user 2026-11-25): Give Out Jobs
 * (Sort New Jobs + Give Out IT Jobs), Summary (Problem Summary + IT Summary)
 * and People (Work per Person + IT Staff Scores). The word lives in the URL
 * (`?type=`) so each old address can redirect straight to its side. A side the
 * person may not open is left off, and with one side left there is no switch.
 */
export function JobTypeSwitch({
  value,
  canRepair,
  canIt = true,
  canComplaint = false,
  basePath = "/resolve/triage",
}: {
  value: JobType;
  canRepair: boolean;
  canIt?: boolean;
  canComplaint?: boolean;
  basePath?: string;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const options = [
    ...(canRepair ? [{ value: "repair" as const, label: "Repair" }] : []),
    ...(canIt ? [{ value: "it" as const, label: "IT" }] : []),
    ...(canComplaint ? [{ value: "complaint" as const, label: "Complaint" }] : []),
  ];
  if (options.length < 2) return null;
  return (
    <ToggleGroup
      label="Job type"
      role="tablist"
      value={value}
      options={options}
      onChange={(next) => startTransition(() => router.push(`${basePath}?type=${next}`))}
    />
  );
}
