import { PageHeader } from "@/components/ui/page-header";
import { SetupTabs } from "@/components/resolve/admin/setup-tabs";
import { TradesScreen } from "@/components/resolve/admin/trades-screen";
import { TeamsScreen } from "@/components/resolve/admin/teams-screen";
import { RoutingScreen } from "@/components/resolve/admin/routing-screen";
import { requireRh } from "@/lib/resolve/auth";
import { listPeople, listPlaces, listRoutingOverrides, listTeams, listTrades } from "@/lib/resolve/service";

/**
 * Resolve ▸ Settings ▸ Repair Setup (user 2026-11-25). Repair Types, Repair
 * Teams and Who Gets Which Job were three sidebar rows answering one question —
 * who fixes what — so they are now three tabs of one screen. Each tab is the
 * same screen it always was; the old addresses redirect here with `?tab=`.
 */
export default async function RepairSetupPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await requireRh("admin");
  const [{ tab }, trades, teams, people, rules, places] = await Promise.all([
    searchParams,
    listTrades({ includeInactive: true }),
    listTeams(),
    listPeople(),
    listRoutingOverrides(),
    listPlaces(),
  ]);
  const perms = { canCreate: true, canEdit: true, canDelete: true };
  const tradeOpts = trades.map((t) => ({ id: t.id, name: t.name, inactive: t.inactive }));
  const placeOpts = places.map((p) => ({ id: p.id, name: p.name, inactive: p.inactive }));

  return (
    <div className="space-y-4">
      <PageHeader title="Repair Setup" description="The kinds of repair, the team for each, and special rules that send a job to one person" />
      <SetupTabs
        initial={tab ?? "types"}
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
    </div>
  );
}
