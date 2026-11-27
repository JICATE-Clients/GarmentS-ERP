"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { ToggleGroup } from "@/components/ui/segmented";
import type { JobType } from "@/lib/resolve/job-type";

// The type and `pickJobType` live in a plain module so server pages can call
// it; only the type is re-exported here (a type crosses the boundary freely).
export type { JobType };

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
  canRules = false,
  basePath = "/resolve/triage",
}: {
  /** `rules` is Settings ▸ Job Types & Teams' fourth side only (Assist & Rules). */
  value: JobType | "rules";
  canRepair: boolean;
  canIt?: boolean;
  canComplaint?: boolean;
  canRules?: boolean;
  basePath?: string;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const options = [
    ...(canRepair ? [{ value: "repair" as const, label: "Repair" }] : []),
    ...(canIt ? [{ value: "it" as const, label: "IT" }] : []),
    ...(canComplaint ? [{ value: "complaint" as const, label: "Complaint" }] : []),
    ...(canRules ? [{ value: "rules" as const, label: "Assist & Rules" }] : []),
  ];
  if (options.length < 2) return null;
  return (
    <ToggleGroup
      label="Job type"
      role="tablist"
      value={value}
      options={options}
      // A base that already carries a tab (`/resolve/inbox?view=give`) adds
      // the type after it rather than starting a second query string.
      onChange={(next) =>
        startTransition(() => router.push(`${basePath}${basePath.includes("?") ? "&" : "?"}type=${next}`))
      }
    />
  );
}
