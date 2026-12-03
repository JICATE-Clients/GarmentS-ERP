-- =============================================================================
-- 0956 — The Pack Type joins both Accessories Plan slice keys
--
-- User 2026-12-02: "pack ref not working — fix it". The four Pack Ref No
-- Attributes (#19–#22, and #18 folded into #19) were refused by a constant in
-- `exploder.ts` because no pack column existed when they were written. One does
-- now: `garment_order_amendment_quantities.pack_type`, typed on each Quantities
-- row. The engine splits by it from today (`refineByPack`, compose.ts).
--
-- ## THE SAME SHAPE AS 0449 (country) AND 0464 (style)
--
-- A pack split produces rows that differ ONLY in their pack. "Pack Ref No" alone
-- makes one row per Pack Type with style, colour, size and destination all NULL —
-- so without this column:
--
--   * `uq_mba_req_slice` sees SOLID and 5PCS PACK as one key and REFUSES THE
--     SECOND INSERT: the Save dies with a unique violation;
--   * `uq_mba_slice_line_combo_size` lets a figure typed on SOLID's row answer
--     for 5PCS PACK's — one figure silently answering for the other, on the row a
--     purchase order is written from.
--
-- So the column goes on BOTH tables and into BOTH keys in one migration; leaving
-- either out is the two stores disagreeing about what one row is.
--
-- ## NO BACKFILL
--
-- Every existing row was written under a non-pack grain, where the pack is not
-- an axis — NULL is its correct value there ("every pack"), exactly as a NULL
-- `country_id` means "every destination". No stored figure changes meaning.
--
-- ## TEXT, UPPER-CASED BY THE ENGINE
--
-- A Pack Type is a typed name (0472 / 2026-08-27, "manual entry"), not a lookup
-- row, so this is text like `combo` and `style_ref_no`. `refineByPack` trims and
-- upper-cases it before it reaches either table.
-- =============================================================================

alter table public.material_bom_amendment_requirements
  add column if not exists pack_type text;

comment on column public.material_bom_amendment_requirements.pack_type is
  'The Pack Type this requirement row is packed under, on a Pack Ref No line and '
  'nowhere else (0956). NULL = every pack. PART OF uq_mba_req_slice.';

alter table public.material_bom_amendment_item_slices
  add column if not exists pack_type text;

comment on column public.material_bom_amendment_item_slices.pack_type is
  'Which Pack Type this override is for (0956). PART OF THE KEY: a Pack Ref No '
  'line produces rows whose only distinguishing axis is this.';

drop index if exists public.uq_mba_req_slice;
create unique index uq_mba_req_slice
  on public.material_bom_amendment_requirements
     (item_line_id, style_ref_no, combo, size_id, country_id, item_color_id, pack_type)
  nulls not distinct;

comment on index public.uq_mba_req_slice is
  'One requirement row per (slice, trim colour). The colour joined the key in 0454; the Pack Type in 0956, when Pack Ref No began splitting by it.';

drop index if exists public.uq_mba_slice_line_combo_size;
create unique index uq_mba_slice_line_combo_size
  on public.material_bom_amendment_item_slices (
    item_line_id,
    coalesce(combo, ''),
    coalesce(size_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(country_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(combination, ''),
    coalesce(style_ref_no, ''),
    coalesce(pack_type, '')
  );

do $assert$
declare
  v_req text;
  v_idx text;
  ax    text;
begin
  select indexdef into v_req from pg_indexes
   where schemaname = 'public' and indexname = 'uq_mba_req_slice';
  select indexdef into v_idx from pg_indexes
   where schemaname = 'public' and indexname = 'uq_mba_slice_line_combo_size';

  if v_req is null or v_idx is null then
    raise exception '0956: a slice key is missing — a drop ran and its create did not';
  end if;

  -- Both keys carry the pack — the parity this migration exists for.
  if position('pack_type' in v_req) = 0 then
    raise exception '0956: uq_mba_req_slice does not include pack_type: %', v_req;
  end if;
  if position('pack_type' in v_idx) = 0 then
    raise exception '0956: uq_mba_slice_line_combo_size does not include pack_type: %', v_idx;
  end if;

  -- What 0449 / 0454 / 0463 / 0464 put in these keys, re-asserted: this
  -- migration rebuilds both, so a mistake here silently un-does them.
  foreach ax in array array['style_ref_no', 'combo', 'size_id', 'country_id', 'item_color_id']
  loop
    if position(ax in v_req) = 0 then
      raise exception '0956: rebuilding uq_mba_req_slice dropped %', ax;
    end if;
  end loop;
  if v_req not like '%NULLS NOT DISTINCT%' then
    raise exception '0956: uq_mba_req_slice lost NULLS NOT DISTINCT — NULL keys would never collide';
  end if;
  foreach ax in array array['style_ref_no', 'combo', 'size_id', 'country_id', 'combination']
  loop
    if position(ax in v_idx) = 0 then
      raise exception '0956: rebuilding uq_mba_slice_line_combo_size dropped %', ax;
    end if;
  end loop;
end
$assert$;
