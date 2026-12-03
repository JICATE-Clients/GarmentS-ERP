import type { ReactNode } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { SetupTabs } from "@/components/resolve/admin/setup-tabs";
import { TradesScreen } from "@/components/resolve/admin/trades-screen";
import { TeamsScreen } from "@/components/resolve/admin/teams-screen";
import { RoutingScreen } from "@/components/resolve/admin/routing-screen";
import { ServiceCategoriesScreen } from "@/components/resolve/admin/service-categories-screen";
import { ServiceSlaScreen } from "@/components/resolve/admin/service-sla-screen";
import { ProblemCatalogScreen } from "@/components/resolve/admin/problem-catalog-screen";
import { UnitSettingsScreen } from "@/components/resolve/admin/unit-settings-screen";
import { ComplaintCategoriesScreen } from "@/components/resolve/complaints/categories-screen";
import { JobTypeSwitch, type JobType } from "@/components/resolve/work/job-type-switch";
import { getCurrentLocationId } from "@/lib/auth/location";
import { requireRh } from "@/lib/resolve/auth";
import { listCatalog, listCatalogRouting } from "@/lib/resolve/catalog-service";
import { getDeskUnitSettings, listDeskApproverIds, listServiceCategories, listServiceSla } from "@/lib/resolve/desk-service";
import {
  getUnitSettings,
  listComplaintCategories,
  listPeople,
  listPlaces,
  listRoutingOverrides,
  listTeams,
  listTrades,
} from "@/lib/resolve/service";

/**
 * Resolve ▸ Settings ▸ Job Types & Teams (user 2026-11-26: Settings cut from 6
 * rows to 3). Repair Setup, IT Desk Setup and Complaint Types answered one
 * question, who handles each kind of job, for three kinds of job. So they are
 * one row with a Repair / IT / Complaint switch, the same switch See Progress
 * uses. Each side keeps its own tabs and every screen is unchanged; only the
 * open side's data is read. The old addresses redirect here with `?type=&tab=`.
 *
 * The Assist & Unit Rules row was removed the same day (user 2026-11-26, option
 * A): its two tabs, Problem List and Unit Rules, are this page's fourth side,
 * "Assist & Rules" (`?type=rules`), so nothing it set became unreachable.
 */
type Side = JobType | "rules";

const DESCRIPTION: Record<Side, string> = {
  repair: "The kinds of repair, the team for each, and special rules that send a job to one person",
  it: "Kinds of IT request with their team and starting priority, and how soon IT must reply and fix",
  complaint: "What a concern can be about, who looks into it, and who may see the confidential ones",
  rules: "What Garment Assist offers a reporter, who hears about late jobs, how long each job has, and how new jobs are sorted",
};

const pickType = (raw: string | undefined): Side =>
  raw === "it" || raw === "complaint" || raw === "rules" ? raw : "repair";

export default async function JobTypesPage({ searchParams }: { searchParams: Promise<{ type?: string; tab?: string }> }) {
  await requireRh("admin");
  const sp = await searchParams;
  const type = pickType(sp.type);
  const perms = { canCreate: true, canEdit: true, canDelete: true };

  let body: ReactNode;
  if (type === "repair") {
    const [trades, teams, people, rules, places] = await Promise.all([
      listTrades({ includeInactive: true }),
      listTeams(),
      listPeople(),
      listRoutingOverrides(),
      listPlaces(),
    ]);
    const tradeOpts = trades.map((t) => ({ id: t.id, name: t.name, inactive: t.inactive }));
    const placeOpts = places.map((p) => ({ id: p.id, name: p.name, inactive: p.inactive }));
    body = (
      <SetupTabs
        key="repair"
        initial={sp.tab ?? "types"}
        items={[
          { key: "types", label: "Repair Types", content: <TradesScreen rows={trades} perms={perms} /> },
          { key: "teams", label: "Teams", content: <TeamsScreen rows={teams} perms={perms} people={people} trades={tradeOpts} /> },
          {
            key: "rules",
            label: "Special Rules",
            content: <RoutingScreen rows={rules} perms={perms} people={people} trades={tradeOpts} places={placeOpts} />,
          },
        ]}
      />
    );
  } else if (type === "it") {
    const [rows, teams, sla, loc] = await Promise.all([
      listServiceCategories(),
      listTeams(),
      listServiceSla(),
      getCurrentLocationId(),
    ]);
    body = (
      <SetupTabs
        key="it"
        initial={sp.tab ?? "types"}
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
    );
  } else if (type === "complaint") {
    const [rows, people] = await Promise.all([listComplaintCategories(), listPeople()]);
    body = <ComplaintCategoriesScreen rows={rows} perms={perms} people={people} />;
  } else {
    const [{ areas, items }, routing, settings, people, desk, deskApproverIds] = await Promise.all([
      listCatalog(),
      listCatalogRouting(),
      getUnitSettings(),
      listPeople(),
      getDeskUnitSettings(),
      // Only feeds an advisory warning: a failed read hides the warning, never the page.
      listDeskApproverIds().catch(() => null),
    ]);
    // `keepMounted`: Unit Rules is a form with its own Save, and a tab switch
    // must not throw away what was typed into it.
    body = (
      <SetupTabs
        key="rules"
        keepMounted
        initial={sp.tab ?? "assist"}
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
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Job Types & Teams"
        description={DESCRIPTION[type]}
        actions={<JobTypeSwitch value={type} canRepair canIt canComplaint canRules basePath="/resolve/setup/job-types" />}
      />
      {body}
    </div>
  );
}
