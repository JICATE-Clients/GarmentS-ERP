"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { ToggleGroup } from "@/components/ui/segmented";

export type JobType = "repair" | "it";

/**
 * Repair / IT on Give Out Jobs (user 2026-11-25: "Sort New Jobs" and "Give Out
 * IT Jobs" merged into one sidebar row). The word lives in the URL (`?type=`)
 * so the old /resolve/desk address can redirect straight to the IT view.
 */
export function JobTypeSwitch({ value, canRepair }: { value: JobType; canRepair: boolean }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const options = [
    ...(canRepair ? [{ value: "repair" as const, label: "Repair" }] : []),
    { value: "it" as const, label: "IT" },
  ];
  if (options.length < 2) return null;
  return (
    <ToggleGroup
      label="Job type"
      role="tablist"
      value={value}
      options={options}
      onChange={(next) => startTransition(() => router.push(`/resolve/triage?type=${next}`))}
    />
  );
}
