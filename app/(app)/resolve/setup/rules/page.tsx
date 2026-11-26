import { PageHeader } from "@/components/ui/page-header";
import { SetupTabs } from "@/components/resolve/admin/setup-tabs";
import { ProblemCatalogScreen } from "@/components/resolve/admin/problem-catalog-screen";
import { UnitSettingsScreen } from "@/components/resolve/admin/unit-settings-screen";
import { requireRh } from "@/lib/resolve/auth";
import { listCatalog, listCatalogRouting } from "@/lib/resolve/catalog-service";
import { getDeskUnitSettings, listDeskApproverIds } from "@/lib/resolve/desk-service";
import { getUnitSettings, listPeople } from "@/lib/resolve/service";

/**
 * Resolve ▸ Settings ▸ Assist & Unit Rules (user 2026-11-26: Settings cut from
 * 6 rows to 3). Problem List (what Raagam Assist offers a reporter) and Unit
 * Rules (alerts, days per job, sorting) both set how this unit behaves, so they
 * are two tabs. `keepMounted`: Unit Rules is a form with its own Save, and a
 * tab switch must not throw away what was typed into it.
 */
export default async function AssistUnitRulesPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await requireRh("admin");
  const [{ tab }, { areas, items }, routing, settings, people, desk, deskApproverIds] = await Promise.all([
    searchParams,
    listCatalog(),
    listCatalogRouting(),
    getUnitSettings(),
    listPeople(),
    getDeskUnitSettings(),
    // Only feeds an advisory warning — a failed read hides the warning, never the page.
    listDeskApproverIds().catch(() => null),
  ]);
  const perms = { canCreate: true, canEdit: true, canDelete: true };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Assist & Unit Rules"
        description="What Raagam Assist offers a reporter, who hears about late jobs, how long each job has, and how new jobs are sorted"
      />
      <SetupTabs
        keepMounted
        initial={tab ?? "assist"}
        items={[
          {
            key: "assist",
            label: "Problem List",
            content: <ProblemCatalogScreen areas={areas} items={items} routing={routing} perms={perms} />,
          },
          {
            key: "unit",
            label: "Unit Rules",
            // Keyed by unit so switching units in the topbar reopens the form on that unit's values.
            content: (
              <UnitSettingsScreen
                key={settings.location_id}
                settings={settings}
                desk={desk}
                deskApproverIds={deskApproverIds}
                people={people}
              />
            ),
          },
        ]}
      />
    </div>
  );
}
