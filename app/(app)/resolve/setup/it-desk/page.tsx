import { PageHeader } from "@/components/ui/page-header";
import { SetupTabs } from "@/components/resolve/admin/setup-tabs";
import { ServiceCategoriesScreen } from "@/components/resolve/admin/service-categories-screen";
import { ServiceSlaScreen } from "@/components/resolve/admin/service-sla-screen";
import { getCurrentLocationId } from "@/lib/auth/location";
import { requireRh } from "@/lib/resolve/auth";
import { listServiceCategories, listServiceSla } from "@/lib/resolve/desk-service";
import { listTeams } from "@/lib/resolve/service";

/**
 * Resolve ▸ Settings ▸ IT Desk Setup (user 2026-11-25). IT Help Types sets each
 * request's starting priority and IT Reply Time sets the minutes per priority —
 * read together, so one screen with two tabs. The old addresses redirect here.
 */
export default async function ItDeskSetupPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await requireRh("admin");
  const [{ tab }, rows, teams, sla, loc] = await Promise.all([
    searchParams,
    listServiceCategories(),
    listTeams(),
    listServiceSla(),
    getCurrentLocationId(),
  ]);
  const perms = { canCreate: true, canEdit: true, canDelete: true };

  return (
    <div className="space-y-4">
      <PageHeader title="IT Desk Setup" description="Kinds of IT request with their team and starting priority, and how soon IT must reply and fix" />
      <SetupTabs
        initial={tab ?? "types"}
        items={[
          {
            key: "types",
            label: "Help Types",
            content: (
              <ServiceCategoriesScreen
                rows={rows}
                perms={perms}
                teams={teams.map((t) => ({ id: t.id, name: t.name, inactive: t.inactive }))}
              />
            ),
          },
          // Keyed by unit so switching units in the topbar reopens the grid on that unit's values.
          { key: "reply-time", label: "Reply Time", content: <ServiceSlaScreen key={loc ?? "none"} sla={sla} /> },
        ]}
      />
    </div>
  );
}
