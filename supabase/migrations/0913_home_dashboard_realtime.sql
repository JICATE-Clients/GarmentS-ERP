-- 0913 — HOME IS LIVE (user 2026-11-20: "build it in realtime").
--
-- The Home dashboard (app/(app)/(dashboard)/page.tsx) subscribes to every table its
-- cards read and refreshes on change (components/dashboard/home/live-sync.tsx).
-- Realtime delivers only tables in the `supabase_realtime` publication, which held
-- seven (notifications, chat, tickets, punches). This adds the twelve business tables
-- the cards read.
--
-- SAFE BY CONSTRUCTION: Realtime applies each table's SELECT policy per subscriber, so
-- a person is told only about rows they could already read — a store keeper is not
-- told about a payable. The client never reads the payload; it only re-runs the page.
--
-- Additive and reversible: `alter publication supabase_realtime drop table …`.
-- Each table is added only if it is not already a member, so a re-run is a no-op.

do $$
declare
  t text;
begin
  foreach t in array array[
    'purchase_orders',
    'po_line_items',
    'grns',
    'grn_line_items',
    'approval_runs',
    'sales_orders',
    'garment_order_amendments',
    'order_work_flow_milestones',
    'stock_ledger',
    'order_budgets',
    'receivables',
    'payables'
  ]
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
