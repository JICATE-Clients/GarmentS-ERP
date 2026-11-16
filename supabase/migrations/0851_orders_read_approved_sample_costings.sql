-- 0851 — Orders roles may READ approved sample costings (user 2026-11-16:
-- "give orders roles read access to approved costings").
--
-- WHY. 0850 links an order style line to the buyer-approved sample costing it
-- was based on, and three Orders screens read that costing: Order Entry's
-- "Approved Sample / Costing" picker + prefill, Material BOM's "Fill from
-- Approved Sample", and the Order Budget's sample rates / the MD's Sample vs
-- Order Budget matrix. Every table behind a costing is gated on
-- `sales:view` (0005 · 0683 · 0688 · 0690 · 0692 · 0715), so a Merchandiser who
-- holds `orders:view` but not `sales:view` saw an EMPTY picker — not an error,
-- just nothing, the failure this repo keeps recording.
--
-- WHAT. One ADDITIONAL permissive SELECT policy per table. Postgres ORs
-- permissive policies, so every existing `sales:*` rule is untouched and a
-- Sales user reads exactly what they read before. Nothing here grants a
-- write.
--
-- SCOPE — approved SAMPLE costings only, and only what hangs off them:
--   * a cost sheet with costing_type = 'sample' and status 'approved', or
--     'superseded' with approved_at stamped (0725's rule: a revised-after-
--     approval sheet is still the version the buyer approved, and an order
--     already linked to it must keep reading its baseline);
--   * that sheet's lines (pieces, fabrics + their processes / yarns, weights,
--     trims, piece processes, quotes);
--   * the sample enquiry (opportunities) and sample style (styles, its sizes,
--     its fabric structures) the sheet names — needed for "[Sample No] /
--     [Style Name]" and the prefill. Enquiries and styles with no approved
--     costing stay Sales-only.
-- Drafts, Under Progress and rejected costings stay Sales-only: they are not
-- a quote the buyer agreed, and nothing on the Orders side may base on them.
--
-- THE PREDICATE IS ONE SECURITY DEFINER FUNCTION, not an EXISTS per policy.
-- An inline `exists (select from cost_sheets …)` inside a child's policy is
-- itself subject to cost_sheets' RLS, which is the recursion/cost trap 0682
-- recorded for the lv_* predicates. The function reads past RLS and returns a
-- boolean only — it exposes nothing a caller could not already learn from the
-- policy outcome. Grants per AGENTS.md "Function grants": revoked from
-- public AND anon in one statement.

create or replace function public.is_approved_sample_costing(p_cost_sheet_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1 from public.cost_sheets c
     where c.id = p_cost_sheet_id
       and c.costing_type = 'sample'
       and (c.status = 'approved' or (c.status = 'superseded' and c.approved_at is not null))
  );
$$;

revoke all on function public.is_approved_sample_costing(uuid) from public, anon;
grant execute on function public.is_approved_sample_costing(uuid) to authenticated;

-- Same rule, keyed by what a child row carries.
create or replace function public.is_approved_sample_fabric_line(p_fabric_line_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1 from public.sample_costing_fabrics f
     where f.id = p_fabric_line_id
       and public.is_approved_sample_costing(f.cost_sheet_id)
  );
$$;
revoke all on function public.is_approved_sample_fabric_line(uuid) from public, anon;
grant execute on function public.is_approved_sample_fabric_line(uuid) to authenticated;

create or replace function public.is_approved_sample_piece(p_piece_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1 from public.sample_costing_pieces p
     where p.id = p_piece_id
       and public.is_approved_sample_costing(p.cost_sheet_id)
  );
$$;
revoke all on function public.is_approved_sample_piece(uuid) from public, anon;
grant execute on function public.is_approved_sample_piece(uuid) to authenticated;

-- A sample enquiry / sample style is visible when an approved costing names it.
create or replace function public.has_approved_sample_costing_for_opportunity(p_opportunity_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1 from public.cost_sheets c
     where c.opportunity_id = p_opportunity_id
       and c.costing_type = 'sample'
       and (c.status = 'approved' or (c.status = 'superseded' and c.approved_at is not null))
  );
$$;
revoke all on function public.has_approved_sample_costing_for_opportunity(uuid) from public, anon;
grant execute on function public.has_approved_sample_costing_for_opportunity(uuid) to authenticated;

create or replace function public.has_approved_sample_costing_for_style(p_style_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1 from public.cost_sheets c
     where c.style_id = p_style_id
       and c.costing_type = 'sample'
       and (c.status = 'approved' or (c.status = 'superseded' and c.approved_at is not null))
  );
$$;
revoke all on function public.has_approved_sample_costing_for_style(uuid) from public, anon;
grant execute on function public.has_approved_sample_costing_for_style(uuid) to authenticated;

-- ---------------------------------------------------------------- the header
drop policy if exists cost_sheets_orders_read_approved_sample on public.cost_sheets;
create policy cost_sheets_orders_read_approved_sample on public.cost_sheets
  for select to authenticated
  using (
    public.has_permission('orders', 'view')
    and costing_type = 'sample'
    and (status = 'approved' or (status = 'superseded' and approved_at is not null))
  );

-- ---------------------------------------------------------- lines by sheet id
do $$
declare t text;
begin
  foreach t in array array[
    'sample_costing_pieces', 'sample_costing_fabrics', 'sample_costing_component_weights',
    'sample_costing_trims', 'sample_costing_quotes'
  ] loop
    execute format('drop policy if exists %1$s_orders_read on public.%1$I', t);
    execute format('create policy %1$s_orders_read on public.%1$I for select to authenticated
                      using (public.has_permission(''orders'', ''view'')
                             and public.is_approved_sample_costing(cost_sheet_id))', t);
  end loop;
end $$;

-- ------------------------------------------------------- lines of a fabric line
do $$
declare t text;
begin
  foreach t in array array['sample_costing_fabric_processes', 'sample_costing_fabric_yarns'] loop
    execute format('drop policy if exists %1$s_orders_read on public.%1$I', t);
    execute format('create policy %1$s_orders_read on public.%1$I for select to authenticated
                      using (public.has_permission(''orders'', ''view'')
                             and public.is_approved_sample_fabric_line(fabric_line_id))', t);
  end loop;
end $$;

-- --------------------------------------------------------- lines of a piece
drop policy if exists sample_costing_piece_processes_orders_read on public.sample_costing_piece_processes;
create policy sample_costing_piece_processes_orders_read on public.sample_costing_piece_processes
  for select to authenticated
  using (public.has_permission('orders', 'view') and public.is_approved_sample_piece(piece_id));

-- ------------------------------------------ the sample enquiry and sample style
drop policy if exists opportunities_orders_read_approved_sample on public.opportunities;
create policy opportunities_orders_read_approved_sample on public.opportunities
  for select to authenticated
  using (public.has_permission('orders', 'view')
         and public.has_approved_sample_costing_for_opportunity(id));

drop policy if exists styles_orders_read_approved_sample on public.styles;
create policy styles_orders_read_approved_sample on public.styles
  for select to authenticated
  using (public.has_permission('orders', 'view')
         and public.has_approved_sample_costing_for_style(id));

drop policy if exists style_sizes_orders_read_approved_sample on public.style_sizes;
create policy style_sizes_orders_read_approved_sample on public.style_sizes
  for select to authenticated
  using (public.has_permission('orders', 'view')
         and public.has_approved_sample_costing_for_style(style_id));

drop policy if exists sample_style_fabric_structures_orders_read on public.sample_style_fabric_structures;
create policy sample_style_fabric_structures_orders_read on public.sample_style_fabric_structures
  for select to authenticated
  using (public.has_permission('orders', 'view')
         and public.has_approved_sample_costing_for_style(style_id));
