-- 0929 · PROCESSING DELIVERY — A LINE'S COLOUR AND SHADE ARE KEPT WHATEVER THE DELIVERY'S FIRST PROCESS (2026-11-20).
--
-- Process left the header for a column of the fabric lines (user, screenshot 4284): each line picks its own
-- process(es), and the delivery's process is DERIVED — the first line's first step. A line whose route has a
-- DYEING step needs its Target Colour, Shade No and Shade Group even when the first line is, say, Compacting.
-- processing_draft_replace kept those three only `when v_kind = 'dyeing'` (the delivery's process type), so a
-- draft re-saved with a dyeing line behind a non-dyeing first line silently lost them. The action already
-- writes them per line on a new delivery; this makes the draft save do the same. Nulls stay nulls.
--
-- Patched IN PLACE from the live body (0927's): each anchor must match exactly once, or this refuses.

do $patch$
declare
  v_def text;
  n integer;
  pairs text[][] := array[
    array[E'case when v_kind = ''dyeing'' then nullif(upper(btrim(coalesce(l->>''color_name'', ''''))), '''') end',
          E'nullif(upper(btrim(coalesce(l->>''color_name'', ''''))), '''')'],
    array[E'case when v_kind = ''dyeing'' then nullif(l->>''shade_group'', '''') end',
          E'nullif(l->>''shade_group'', '''')'],
    array[E'case when v_kind = ''dyeing'' then nullif(upper(btrim(coalesce(l->>''shade_no'', ''''))), '''') end',
          E'nullif(upper(btrim(coalesce(l->>''shade_no'', ''''))), '''')']
  ];
  i integer;
begin
  v_def := pg_get_functiondef('public.processing_draft_replace(uuid, jsonb, jsonb, jsonb)'::regprocedure);
  for i in 1 .. array_length(pairs, 1) loop
    n := (length(v_def) - length(replace(v_def, pairs[i][1], ''))) / length(pairs[i][1]);
    if n <> 1 then
      raise exception '0929: processing_draft_replace anchor % found % times — the live body moved', i, n;
    end if;
    v_def := replace(v_def, pairs[i][1], pairs[i][2]);
  end loop;
  execute v_def;
end;
$patch$;

revoke all on function public.processing_draft_replace(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.processing_draft_replace(uuid, jsonb, jsonb, jsonb) to authenticated;
