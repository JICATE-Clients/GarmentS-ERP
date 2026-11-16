-- 0853 — Orders roles read an APPROVED sample's style children too
-- (extends 0851, user 2026-11-16: "give orders roles read access to approved
-- costings", then "fetch all the details from sample to order").
--
-- Order Entry's prefill now brings the sample STYLE's coordinates, combos,
-- garment processes and files onto the order line. Those four tables are
-- `sales:view`-only (0683 · 0686 · 0722), so for a merchandiser holding just
-- `orders:view` each read came back EMPTY — no error, just a coordinate grid
-- that silently stayed blank. Same shape and same scope as 0851: one extra
-- permissive SELECT per table, through 0851's SECURITY DEFINER predicate, so
-- only a style that an approved (or approved-then-revised) sample costing
-- names is visible. Nothing is granted for writing.
--
-- `sample_style_files` here is the ROW (name, path, flags). The OBJECT in the
-- private `sample-docs` bucket stays `sales:view`-only: the order copies it
-- server-side (`copySampleFilesToOrder`, service role, path derived from the
-- approved sheet), so no storage policy is widened.

do $$
declare t text;
begin
  foreach t in array array[
    'sample_style_coordinates', 'style_combos', 'sample_style_processes', 'sample_style_files'
  ] loop
    execute format('drop policy if exists %1$s_orders_read on public.%1$I', t);
    execute format('create policy %1$s_orders_read on public.%1$I for select to authenticated
                      using (public.has_permission(''orders'', ''view'')
                             and public.has_approved_sample_costing_for_style(style_id))', t);
  end loop;
end $$;
