-- 0930 · PROCESSING FABRIC RECEIPT — FLAT KNIT COMES BACK IN PIECES AND KG, SIZE BY SIZE (user 2026-11-21).
--
-- The client's flat-knit rule (collars, cuffs, trims): received by BOTH pieces and weight, on rows per size,
-- inline — never by weight alone. The knitting GRN does it (0923) and the processing DELIVERY sends that way
-- (0926); this is the third leg — the processing GRN, when the dyed collars come back from the processor.
--
--   dc_receipt_lines.pieces     — the line's pieces (Σ of its size rows, or typed when the DC had no sizes).
--   dc_receipt_line_sizes       — one row per size: pieces + kg; Σ kg = the line's received kg.
--
-- process_receipt_post (patched IN PLACE from its live body — 0927's — by one anchor that must match once):
--   a line may carry `sizes: [{size_id, pieces, net_kg}]` and/or `pieces`; the sizes' kg must add up to the
--   received kg; and a FLAT-KNIT output item (items.fabric_structure → config_lookups 'flat_knit') that brought
--   fabric back is refused without pieces. Stock still moves in kg; pieces are recorded beside it. The size
--   rows go with their line (ON DELETE CASCADE), so processing_receipt_delete needs nothing.

alter table public.dc_receipt_lines
  add column if not exists pieces integer check (pieces is null or pieces > 0);
comment on column public.dc_receipt_lines.pieces is 'Flat knit: pieces received (Σ of dc_receipt_line_sizes) (0930).';

create table if not exists public.dc_receipt_line_sizes (
  id uuid primary key default gen_random_uuid(),
  receipt_line_id uuid not null references public.dc_receipt_lines(id) on delete cascade,
  size_id uuid references public.config_lookups(id),
  pieces integer not null check (pieces > 0),
  net_kg numeric(14, 3) not null check (net_kg > 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
comment on table public.dc_receipt_line_sizes is
  'A flat-knit processing receipt line''s sizes — pieces and kg each; Σ kg = the line''s received kg (0930).';
create index if not exists dc_receipt_line_sizes_line_idx on public.dc_receipt_line_sizes (receipt_line_id);

-- Read-only to the app, like its siblings (0922): every write goes through process_receipt_post.
-- location-scope: follows dc_receipts.location_id through its parent line.
alter table public.dc_receipt_line_sizes enable row level security;
drop policy if exists dc_receipt_line_sizes_read on public.dc_receipt_line_sizes;
create policy dc_receipt_line_sizes_read on public.dc_receipt_line_sizes for select to authenticated
  using (((select public.has_permission('stores', 'view')) or (select public.has_permission('materials_purchase', 'view')))
         and exists (select 1 from public.dc_receipt_lines l join public.dc_receipts r on r.id = l.receipt_id
                      where l.id = dc_receipt_line_sizes.receipt_line_id
                        and coalesce(r.location_id = (select public.current_location()), false)));

do $patch$
declare
  v_def text;
  n integer;
  anchor text := E'    if v_steps > 0 and jsonb_typeof(j->''stages'') = ''array'' then\n      insert into public.dc_receipt_line_stages';
  block text := E'    -- 0930: FLAT KNIT — pieces and kg by size; the sizes'' kg is the received kg; no pieces, no flat line.\n'
    || E'    if jsonb_typeof(j->''sizes'') = ''array'' and jsonb_array_length(j->''sizes'') > 0 then\n'
    || E'      if exists (select 1 from jsonb_array_elements(j->''sizes'') z\n'
    || E'                  where coalesce(nullif(z->>''pieces'', '''')::numeric, 0) <= 0 or coalesce(nullif(z->>''net_kg'', '''')::numeric, 0) <= 0\n'
    || E'                     or nullif(z->>''pieces'', '''')::numeric <> trunc(nullif(z->>''pieces'', '''')::numeric)) then\n'
    || E'        raise exception ''%: every size needs whole pieces and its weight (kg)'', v_name using errcode = ''P0001'';\n'
    || E'      end if;\n'
    || E'      if abs(coalesce((select sum((z->>''net_kg'')::numeric) from jsonb_array_elements(j->''sizes'') z), 0) - round(v_recv, 3)) > 0.001 then\n'
    || E'        raise exception ''%: the sizes add up to % kg, not the % kg received'', v_name,\n'
    || E'          round((select sum((z->>''net_kg'')::numeric) from jsonb_array_elements(j->''sizes'') z), 3), round(v_recv, 3) using errcode = ''P0001'';\n'
    || E'      end if;\n'
    || E'      insert into public.dc_receipt_line_sizes (receipt_line_id, size_id, pieces, net_kg, sort_order)\n'
    || E'      select v_line, nullif(z.value->>''size_id'', '''')::uuid, (z.value->>''pieces'')::integer, round((z.value->>''net_kg'')::numeric, 3), (z.ord - 1)::integer\n'
    || E'        from jsonb_array_elements(j->''sizes'') with ordinality z(value, ord);\n'
    || E'      update public.dc_receipt_lines\n'
    || E'         set pieces = (select sum((z->>''pieces'')::integer) from jsonb_array_elements(j->''sizes'') z)\n'
    || E'       where id = v_line;\n'
    || E'    elsif coalesce(nullif(j->>''pieces'', '''')::integer, 0) > 0 then\n'
    || E'      update public.dc_receipt_lines set pieces = (j->>''pieces'')::integer where id = v_line;\n'
    || E'    end if;\n'
    || E'    if v_recv > 0 and exists (select 1 from public.items i join public.config_lookups c on c.id = i.fabric_structure_id\n'
    || E'                               where i.id = v_out and lower(c.code) = ''flat_knit'')\n'
    || E'       and not exists (select 1 from public.dc_receipt_lines x where x.id = v_line and coalesce(x.pieces, 0) > 0) then\n'
    || E'      raise exception ''%: a flat-knit line comes back in pieces as well as kg — enter the pieces'', v_name using errcode = ''P0001'';\n'
    || E'    end if;\n\n';
begin
  v_def := pg_get_functiondef('public.process_receipt_post(uuid, jsonb, jsonb)'::regprocedure);
  n := (length(v_def) - length(replace(v_def, anchor, ''))) / length(anchor);
  if n <> 1 then
    raise exception '0930: process_receipt_post anchor found % times — the live body moved; re-write against it', n;
  end if;
  v_def := replace(v_def, anchor, block || anchor);
  execute v_def;
end;
$patch$;

revoke all on function public.process_receipt_post(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.process_receipt_post(uuid, jsonb, jsonb) to authenticated;
