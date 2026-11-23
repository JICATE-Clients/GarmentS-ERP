-- 0923 — FLAT KNIT IS RECEIVED IN PIECES AND KG, SIZE BY SIZE (client recording 2026-11-20).
--
-- "Flat knit items cannot be received by weight alone": collars, cuffs and trims come off a flat
-- machine as individual pieces, made per garment size. So a flat-knit line of a Fabric Receipt asks
-- for BOTH Pieces and Weight (kg), on rows opened inline per size — no popup. Circular body fabric
-- is unchanged: kg (+ rolls).
--
--   knitting_receipt_fabrics.pieces       — the line's piece count (Σ of its size rows, or typed).
--   knitting_receipt_fabric_sizes         — one row per size: pieces + kg. Σ kg = the line's net kg.
--
-- Stock still moves in KG (the ledger's unit for fabric); pieces are recorded beside it. The rows go
-- with their line: reverse / delete / edit remove the line, and ON DELETE CASCADE takes its sizes.
--
-- THE ONE WRITER is knitting_receipt_post (the GRN and Edit both go through it). It is patched IN
-- PLACE from its LIVE body: the new block is inserted after one exact anchor, and the migration
-- refuses to run if that anchor is not found exactly once — so it can never land on a body it was
-- not written against (that function has been rebuilt by 0882, 0892, 0896, 0910, 0911).
--
-- A FLAT-KNIT LINE WITHOUT PIECES IS REFUSED (items.fabric_structure_id → config_lookups 'flat_knit'),
-- in the same function, so no screen or import can post one by weight alone.

alter table public.knitting_receipt_fabrics
  add column if not exists pieces integer check (pieces is null or pieces > 0);

create table if not exists public.knitting_receipt_fabric_sizes (
  id uuid primary key default gen_random_uuid(),
  receipt_fabric_id uuid not null references public.knitting_receipt_fabrics(id) on delete cascade,
  size_id uuid references public.config_lookups(id),
  pieces integer not null check (pieces > 0),
  net_kg numeric(14, 3) not null check (net_kg > 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists idx_krfs_line on public.knitting_receipt_fabric_sizes(receipt_fabric_id);

-- Read in the receipt's own unit, exactly as the bin split (knitting_receipt_fabric_bins) is; no
-- write policy — rows are written only by the SECURITY DEFINER poster.
alter table public.knitting_receipt_fabric_sizes enable row level security;
drop policy if exists knitting_receipt_fabric_sizes_read on public.knitting_receipt_fabric_sizes;
create policy knitting_receipt_fabric_sizes_read on public.knitting_receipt_fabric_sizes
  for select using (
    (select public.has_permission('stores', 'view'))
    and exists (
      select 1
        from public.knitting_receipt_fabrics f
        join public.knitting_receipts r on r.id = f.receipt_id
       where f.id = knitting_receipt_fabric_sizes.receipt_fabric_id
         and coalesce(r.location_id = (select public.current_location()), false)
    )
  );

do $mig$
declare
  v_def text;
  v_anchor constant text := $a$    returning id into v_line;
$a$;
  v_block constant text := $b$
    -- 0923: FLAT KNIT — pieces and kg, size by size. `sizes` = [{size_id, pieces, net_kg}], Σ kg = the line.
    if jsonb_typeof(f->'sizes') = 'array' and jsonb_array_length(f->'sizes') > 0 then
      if exists (select 1 from jsonb_array_elements(f->'sizes') sz
                  where coalesce(nullif(sz->>'pieces', '')::numeric, 0) <= 0
                     or (sz->>'pieces')::numeric <> trunc((sz->>'pieces')::numeric)
                     or coalesce(nullif(sz->>'net_kg', '')::numeric, 0) <= 0) then
        raise exception '%: every size needs whole pieces and its weight (kg)', kf.fabric_name using errcode = 'P0001';
      end if;
      if abs(coalesce((select sum((sz->>'net_kg')::numeric) from jsonb_array_elements(f->'sizes') sz), 0) - v_net) > 0.001 then
        raise exception '%: the sizes'' weights add up to % kg, not the line''s % kg',
          kf.fabric_name, round((select sum((sz->>'net_kg')::numeric) from jsonb_array_elements(f->'sizes') sz), 3), round(v_net, 3)
          using errcode = 'P0001';
      end if;
      insert into public.knitting_receipt_fabric_sizes (receipt_fabric_id, size_id, pieces, net_kg, sort_order)
      select v_line, nullif(sz->>'size_id', '')::uuid, (sz->>'pieces')::numeric::integer, round((sz->>'net_kg')::numeric, 3), n::int
        from jsonb_array_elements(f->'sizes') with ordinality as t(sz, n);
      update public.knitting_receipt_fabrics
         set pieces = (select sum(s.pieces) from public.knitting_receipt_fabric_sizes s where s.receipt_fabric_id = v_line)
       where id = v_line;
    elsif coalesce(nullif(f->>'pieces', '')::numeric, 0) > 0 then
      if (f->>'pieces')::numeric <> trunc((f->>'pieces')::numeric) then
        raise exception '%: pieces must be a whole number', kf.fabric_name using errcode = 'P0001';
      end if;
      update public.knitting_receipt_fabrics set pieces = (f->>'pieces')::numeric::integer where id = v_line;
    end if;
    if exists (select 1 from public.items i join public.config_lookups cl on cl.id = i.fabric_structure_id
                where i.id = kf.fabric_item_id and cl.code = 'flat_knit')
       and not exists (select 1 from public.knitting_receipt_fabrics x where x.id = v_line and coalesce(x.pieces, 0) > 0) then
      raise exception '%: a flat knit is received in pieces AND weight — enter the pieces', kf.fabric_name using errcode = 'P0001';
    end if;
$b$;
  v_count int;
begin
  v_def := pg_get_functiondef('public.knitting_receipt_post'::regproc);
  if position('0923: FLAT KNIT' in v_def) > 0 then
    raise notice '0923: already applied';
    return;
  end if;
  v_count := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  if v_count <> 1 then
    raise exception '0923: anchor found % times in knitting_receipt_post (expected 1) — re-read the live body', v_count;
  end if;
  execute replace(v_def, v_anchor, v_anchor || v_block);
end
$mig$;
