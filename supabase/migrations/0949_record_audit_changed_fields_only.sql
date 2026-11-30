-- 0949 — THE CHANGE LOG KEEPS ONLY WHAT CHANGED (2026-11-30, database plan,
-- user: "write a migration for review"). NOT APPLIED — for review, applied
-- only in a review slot with the user's go-ahead.
--
-- record_audit (0041) stores, for every UPDATE, the WHOLE row before and the
-- WHOLE row after, beside `changed_fields` — even when one column moved. The
-- audit screen (components/audit/audit-list.tsx) shows an UPDATE as
-- `changed_fields` only, reading each one from old_data / new_data; it shows a
-- full snapshot only for INSERT and DELETE. So for an UPDATE the unchanged
-- keys are stored and never read.
--
-- Measured on the live table before writing this (read-only):
--   12,646 UPDATE rows · old_data + new_data 22 MB · changed keys only 1.1 MB
--   rows that would lose a value the screen shows: 0
-- (20 MB of it is one July backfill: ~1,750 actor-less updates of `items`'
--  UOM / category columns, 17–24 Jul 2026.)
--
-- WHAT CHANGES
--   1. audit_record_change(): an UPDATE stores old_data / new_data as the
--      changed keys only. INSERT and DELETE keep the full row, exactly as now.
--      `updated_at` is still not counted as a change; an UPDATE that changes
--      nothing else still writes no row.
--   2. (OPTIONAL, section 2 below, commented out) compact the rows already
--      stored. It rewrites history rows, so it is left for the reviewer to
--      switch on deliberately.
--
-- WHAT DOES NOT CHANGE: the table, its columns, its RLS, the 22 triggers that
-- call this function, and every reader. A reader that wants an UPDATE's full
-- "after" row reads the record itself; none does today.

-- ---------------------------------------------------------------------------
-- 1. The trigger function: same body as live (checked with
--    pg_get_functiondef on 2026-11-30), with the UPDATE branch slimmed.
-- ---------------------------------------------------------------------------
create or replace function public.audit_record_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_changed text[];
  v_record_id uuid;
begin
  if (tg_op = 'DELETE') then
    v_old := to_jsonb(old);
    v_record_id := (old).id;
  elsif (tg_op = 'INSERT') then
    v_new := to_jsonb(new);
    v_record_id := (new).id;
  else
    v_old := to_jsonb(old);
    v_new := to_jsonb(new);
    v_record_id := (new).id;
    select array_agg(n.key order by n.key)
      into v_changed
    from jsonb_each(v_new) n
    where n.value is distinct from (v_old -> n.key)
      and n.key <> 'updated_at';
    if v_changed is null then
      return new;
    end if;
    -- Only the changed keys: what the audit screen reads, nothing it does not.
    select jsonb_object_agg(k, v_old -> k), jsonb_object_agg(k, v_new -> k)
      into v_old, v_new
    from unnest(v_changed) k;
  end if;

  insert into public.record_audit(
    table_name, record_id, operation, actor_id, old_data, new_data, changed_fields
  ) values (
    tg_table_name, v_record_id, tg_op, auth.uid(), v_old, v_new, v_changed
  );

  return coalesce(new, old);
end;
$$;

-- Function grants (AGENTS.md "Function grants"): both halves, as 0041 did.
revoke execute on function public.audit_record_change() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. OPTIONAL — compact the UPDATE rows already stored (~22 MB -> ~1 MB).
--    Rewrites history in place; every value the audit screen shows is kept
--    (verified: 0 of 12,646 rows lose one). The space returns to Postgres for
--    reuse; the file only shrinks after a VACUUM FULL of record_audit, which
--    locks the table while it runs — do that in a quiet slot, if at all.
--    Uncomment to include.
-- ---------------------------------------------------------------------------
-- update public.record_audit r
--    set old_data = s.slim_old,
--        new_data = s.slim_new
--   from (
--     select id,
--       (select coalesce(jsonb_object_agg(k, old_data -> k), '{}'::jsonb) from unnest(changed_fields) k) as slim_old,
--       (select coalesce(jsonb_object_agg(k, new_data -> k), '{}'::jsonb) from unnest(changed_fields) k) as slim_new
--     from public.record_audit
--     where operation = 'UPDATE' and changed_fields is not null
--   ) s
--  where r.id = s.id;

-- ---------------------------------------------------------------------------
-- VERIFY after applying (read-only):
--   -- the function body carries the slim branch:
--   select pg_get_functiondef('public.audit_record_change()'::regprocedure) like '%unnest(v_changed)%';
--   -- a new UPDATE row holds only its changed keys:
--   select changed_fields, old_data, new_data from public.record_audit
--    where operation = 'UPDATE' order by created_at desc limit 5;
--   -- anon / authenticated still cannot execute it (both rows false):
--   select has_function_privilege('anon', 'public.audit_record_change()', 'execute'),
--          has_function_privilege('authenticated', 'public.audit_record_change()', 'execute');
-- ---------------------------------------------------------------------------
