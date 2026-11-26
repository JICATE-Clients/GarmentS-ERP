"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { ToggleGroup } from "@/components/ui/segmented";

/**
 * A page's own tabs, each a URL, on a Help & Repairs screen that took in a
 * former sidebar row (user 2026-11-26, "apply" on
 * https://claude.ai/artifact/E6TGwZCSMGtzeA6w5gAPJ3): Tell a Problem ▸ For
 * someone who called, My Jobs ▸ Give out, Reports ▸ Summary · People. The
 * choice lives in the URL so each old address redirects straight onto its tab.
 * With one option left there is nothing to switch, so nothing renders.
 */
export function ViewSwitch<V extends string>({
  label,
  value,
  options,
}: {
  label: string;
  value: V;
  options: { value: V; label: string; href: string }[];
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  if (options.length < 2) return null;
  return (
    <ToggleGroup
      label={label}
      role="tablist"
      value={value}
      options={options.map(({ value: v, label: l }) => ({ value: v, label: l }))}
      onChange={(next) => {
        const href = options.find((o) => o.value === next)?.href;
        if (href) startTransition(() => router.push(href));
      }}
    />
  );
}
