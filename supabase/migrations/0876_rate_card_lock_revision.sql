-- 0876 · RATE CARD LOCK, STEP 2 + 3 — A USED RATE CARD IS LOCKED; IT CHANGES BY REVISION
-- (user 2026-11-19; plan doc/process/rate-confirmation-plan.md Phase 5, decisions R1–R3 locked).
--
-- 0875 gave every order rate the card line it came from (`rate_line_id`). This stands on it:
--
--   * A card is IN USE once a line of ANY order linked to it has a SENT DC (status not draft /
--     cancelled) — R2 (a), the spec's "DC Usage Count > 0". For a knitting order the linked row is the
--     knit fabric and its DCs are yarn DCs on its process_order_lines, so a DC is found through
--     dc_line_items.process_order_line_id → process_order_lines.process_order_id — never through
--     delivery_challans.process_order_id, which a yarn DC does not carry.
--   * In use → LOCKED, IN THE DATABASE (triggers on the header AND the lines), so data-io, a stale tab
--     or a second window is refused the same way the screen is: "RTC/26-27/0001 is used on DC-0021,
--     DC-0024 — rates are locked; revise it instead". Only Remarks stay editable (they price nothing).
--     The trigger computes usage with definer rights — a lock must not depend on who is asking.
--   * To change a rate on a used card → REVISE: `rate_confirmation_revise(id, effective)` copies it as
--     RTC/26-27/0001-REV-01 (REV-02 …, numbered along the ROOT's chain), Confirmed On = Effective From.
--     The lookups (knitting_ / dyeing_ / process_confirmed_rates) already take the latest card by
--     Confirmed On, then entry, so NEW orders pick the revision from its date and need no change; past
--     lines keep their copied rate and their 0875 link to the original line.
--
-- DECISIONS (user 2026-11-19):
--   R1 (a) NO MD approval on a revision — the order gate at Issue (0845 KO, 0863 dyeing / finishing)
--          already sends an above-budget rate to the MD, and a card has no RE to compare against.
--   R2 (a) a SENT DC locks the card; a KO issued but not sent can still be re-priced on the KO.
--   R3 (a) Effective From is TODAY OR LATER (Asia/Kolkata), and never before the card it revises — a
--          backdated revision would silently change which rate a back-dated new order picks.
--
-- THE SAVE MOVES INTO SQL. `saveRateConfirmation` rewrote a card by deleting every line and inserting
-- them again. With 0875's links pointing at line ids that orphans them (on delete set null), and on a
-- used card it would be refused line by line anyway. `rate_confirmation_save` updates lines IN PLACE by
-- key, inserts new keys, deletes removed keys — line ids, and the links on them, survive. A line whose
-- values did not change is not written at all, so saving a used card with only new Remarks passes the
-- lock.
--
-- Also: process_rate_confirmation_code() no longer reads a revision's trailing "-REV-01" digits as the
-- year's count, and processing_delivery_delete's GRN refusal (0873) names the DC code(s) too.

-- 1. Revision columns. ---------------------------------------------------------------------------
alter table public.process_rate_confirmations
  add column if not exists revision_of uuid references public.process_rate_confirmations(id),
  add column if not exists rev_no integer not null default 0;
do $c$
begin
  if not exists (select 1 from pg_constraint where conname = 'prc_revision_shape'
                  and conrelid = 'public.process_rate_confirmations'::regclass) then
    alter table public.process_rate_confirmations
      add constraint prc_revision_shape check ((rev_no = 0) = (revision_of is null) and rev_no >= 0);
  end if;
end;
$c$;
create unique index if not exists uq_prc_revision on public.process_rate_confirmations(revision_of, rev_no)
  where revision_of is not null;
comment on column public.process_rate_confirmations.revision_of is
  'Rate card revision (0876): the ROOT card this revises (always the original, never a revision); null on an original.';
comment on column public.process_rate_confirmations.rev_no is
  'Rate card revision (0876): 0 = original, 1 = REV-01 … numbered along the root''s chain.';

-- 2. The year's count skips revision codes (they are set explicitly by rate_confirmation_revise). --
create or replace function public.process_rate_confirmation_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_y int := case when extract(month from (now() at time zone 'Asia/Kolkata')) >= 4
                  then extract(year from (now() at time zone 'Asia/Kolkata'))::int
                  else extract(year from (now() at time zone 'Asia/Kolkata'))::int - 1 end;
  v_tag text := to_char(v_y % 100, 'FM00') || '-' || to_char((v_y + 1) % 100, 'FM00');
  v_n int;
begin
  if new.code is not null then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('process_rate_confirmation_code'));
  select coalesce(max(substring(c.code from '(\d+)$')::int), 0) + 1 into v_n
    from public.process_rate_confirmations c
   where c.code like 'RTC/' || v_tag || '/%'
     and c.code not like '%-REV-%';
  new.code := 'RTC/' || v_tag || '/' || to_char(v_n, 'FM0000');
  return new;
end;
$function$;
revoke all on function public.process_rate_confirmation_code() from public, anon, authenticated;

-- 3. Usage — ONE definition, read by the lock, the editor banner and the list. -------------------
--    Internal (definer, no grant): the lock calls it whatever the caller may see.
create or replace function public.rate_confirmation_dc_map(p_ids uuid[])
returns table(confirmation_id uuid, dc_code text)
language sql
stable
security definer
set search_path to 'public'
as $function$
  with linked as (
    select l.confirmation_id, pol.process_order_id
      from public.process_rate_confirmation_lines l
      join public.process_order_lines pol on pol.rate_line_id = l.id
     where p_ids is null or l.confirmation_id = any (p_ids)
    union
    select l.confirmation_id, f.process_order_id
      from public.process_rate_confirmation_lines l
      join public.process_order_knit_fabrics f on f.rate_line_id = l.id
     where p_ids is null or l.confirmation_id = any (p_ids)
  )
  select distinct k.confirmation_id, coalesce(d.code, 'a DC')
    from linked k
    join public.process_order_lines ol on ol.process_order_id = k.process_order_id
    join public.dc_line_items x on x.process_order_line_id = ol.id
    join public.delivery_challans d on d.id = x.delivery_challan_id
   where d.status not in ('draft', 'cancelled');
$function$;
revoke all on function public.rate_confirmation_dc_map(uuid[]) from public, anon, authenticated;

-- The DC codes standing on one card (editor banner, refusals).
create or replace function public.rate_confirmation_usage(p_id uuid)
returns table(dc_code text)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select m.dc_code
    from public.rate_confirmation_dc_map(array[p_id]) m
   where public.has_permission('stores', 'view')
   order by m.dc_code;
$function$;
revoke all on function public.rate_confirmation_usage(uuid) from public, anon;
grant execute on function public.rate_confirmation_usage(uuid) to authenticated;
comment on function public.rate_confirmation_usage(uuid) is
  'Rate card lock (0876): codes of the sent DCs (not draft / cancelled) on orders linked to this card. Non-empty = locked.';

-- Every card in use, for the list screen.
create or replace function public.rate_confirmation_usage_all()
returns table(confirmation_id uuid, dc_codes text[])
language sql
stable
security definer
set search_path to 'public'
as $function$
  select m.confirmation_id, array_agg(m.dc_code order by m.dc_code)
    from public.rate_confirmation_dc_map(null) m
   where public.has_permission('stores', 'view')
   group by m.confirmation_id;
$function$;
revoke all on function public.rate_confirmation_usage_all() from public, anon;
grant execute on function public.rate_confirmation_usage_all() to authenticated;
comment on function public.rate_confirmation_usage_all() is
  'Rate card lock (0876): every card in use with its sent DC codes — the list''s Used on column.';

-- 4. The lock. -----------------------------------------------------------------------------------
--    Internal: raise the refusal if the card is in use. Shared by both triggers.
create or replace function public.rate_confirmation_assert_unused(p_id uuid)
returns void
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_dcs text;
  v_code text;
begin
  if p_id is null then
    return;
  end if;
  select string_agg(m.dc_code, ', ' order by m.dc_code) into v_dcs
    from public.rate_confirmation_dc_map(array[p_id]) m;
  if v_dcs is not null then
    select code into v_code from public.process_rate_confirmations where id = p_id;
    raise exception '% is used on % — rates are locked; revise it instead', coalesce(v_code, 'This rate confirmation'), v_dcs
      using errcode = 'P0001';
  end if;
end;
$function$;
revoke all on function public.rate_confirmation_assert_unused(uuid) from public, anon, authenticated;

create or replace function public.trg_prc_lock()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_revs text;
begin
  if tg_op = 'UPDATE' then
    -- Remarks price nothing: a change to them alone (or no change at all) always passes.
    if (to_jsonb(new) - 'remarks') = (to_jsonb(old) - 'remarks') then
      return new;
    end if;
    perform public.rate_confirmation_assert_unused(old.id);
    return new;
  end if;
  -- DELETE
  perform public.rate_confirmation_assert_unused(old.id);
  select string_agg(coalesce(code, 'a revision'), ', ' order by rev_no desc) into v_revs
    from public.process_rate_confirmations where revision_of = old.id;
  if v_revs is not null then
    raise exception '% has revisions (%) — delete them first', coalesce(old.code, 'This rate confirmation'), v_revs
      using errcode = 'P0001';
  end if;
  return old;
end;
$function$;
revoke all on function public.trg_prc_lock() from public, anon, authenticated;
drop trigger if exists trg_prc_lock on public.process_rate_confirmations;
create trigger trg_prc_lock before update or delete on public.process_rate_confirmations
  for each row execute function public.trg_prc_lock();

create or replace function public.trg_prcl_lock()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if tg_op = 'UPDATE' then
    if to_jsonb(new) = to_jsonb(old) then
      return new;   -- a no-op write moves no rate
    end if;
    perform public.rate_confirmation_assert_unused(old.confirmation_id);
    if new.confirmation_id is distinct from old.confirmation_id then
      perform public.rate_confirmation_assert_unused(new.confirmation_id);
    end if;
    return new;
  elsif tg_op = 'INSERT' then
    perform public.rate_confirmation_assert_unused(new.confirmation_id);
    return new;
  end if;
  perform public.rate_confirmation_assert_unused(old.confirmation_id);
  return old;
end;
$function$;
revoke all on function public.trg_prcl_lock() from public, anon, authenticated;
drop trigger if exists trg_prcl_lock on public.process_rate_confirmation_lines;
create trigger trg_prcl_lock before insert or update or delete on public.process_rate_confirmation_lines
  for each row execute function public.trg_prcl_lock();

-- 5. Save — replaces the TS delete-and-reinsert. Lines are matched BY KEY and kept. --------------
create or replace function public.rate_confirmation_save(p_id uuid, p_header jsonb, p_lines jsonb)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  c_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  cur record;
  v_vendor uuid;
  v_mode text := p_header->>'pricing_mode';
  v_validity text := coalesce(nullif(p_header->>'validity', ''), 'until_further_notice');
  v_so uuid;
  v_until date;
  v_on date;
  v_remarks text := nullif(upper(btrim(coalesce(p_header->>'remarks', ''))), '');
  v_what text;
  v_keys text[] := '{}';
  v_key text;
  v_rate numeric;
  v_gst numeric;
  v_floor date;
  e record;
  v_id uuid;
begin
  if not public.has_permission('stores', case when p_id is null then 'create' else 'edit' end) then
    raise exception 'You do not have permission to confirm job-work rates' using errcode = '42501';
  end if;

  -- Header (problemOf in rate-confirmation-actions.ts, in the same order).
  if coalesce(p_header->>'vendor_id', '') !~ c_uuid then
    raise exception 'Pick the vendor' using errcode = 'P0001';
  end if;
  v_vendor := (p_header->>'vendor_id')::uuid;
  if v_mode is null or v_mode not in ('category', 'shade', 'process') then
    raise exception 'Pick the pricing' using errcode = 'P0001';
  end if;
  if v_validity not in ('this_order', 'until_date', 'until_further_notice') then
    raise exception 'Pick how long the rate is valid' using errcode = 'P0001';
  end if;
  if nullif(p_header->>'confirmed_on', '') is null then
    raise exception 'Enter the Confirmed On date' using errcode = 'P0001';
  end if;
  v_on := (p_header->>'confirmed_on')::date;
  if v_validity = 'this_order' then
    if coalesce(p_header->>'sales_order_id', '') !~ c_uuid then
      raise exception 'Pick the RE this rate is for' using errcode = 'P0001';
    end if;
    v_so := (p_header->>'sales_order_id')::uuid;
  end if;
  if v_validity = 'until_date' then
    if nullif(p_header->>'valid_until', '') is null then
      raise exception 'Enter the date the rate is valid until' using errcode = 'P0001';
    end if;
    v_until := (p_header->>'valid_until')::date;
    if v_until < v_on then
      raise exception 'Valid Until cannot be before Confirmed On' using errcode = 'P0001';
    end if;
  end if;

  if p_id is not null then
    select * into cur from public.process_rate_confirmations where id = p_id for update;
    if not found then
      raise exception 'That rate confirmation could not be changed — it may have been deleted' using errcode = 'P0002';
    end if;
    if cur.rev_no > 0 then
      -- A revision is the same agreement re-priced: its vendor and pricing are its root's.
      if v_vendor <> cur.vendor_id or v_mode <> cur.pricing_mode then
        raise exception '% is a revision — its vendor and pricing cannot change', coalesce(cur.code, 'This card')
          using errcode = 'P0001';
      end if;
      -- R3 holds on a later edit of the date too: not before today, not before the card it follows.
      if v_on is distinct from cur.confirmed_on then
        if v_on < v_today then
          raise exception 'A revision''s Effective From cannot be before today (%)', to_char(v_today, 'DD/MM/YYYY')
            using errcode = 'P0001';
        end if;
        select max(confirmed_on) into v_floor from public.process_rate_confirmations
         where (id = cur.revision_of or (revision_of = cur.revision_of and rev_no < cur.rev_no));
        if v_floor is not null and v_on < v_floor then
          raise exception 'A revision''s Effective From cannot be before the card it revises (%)', to_char(v_floor, 'DD/MM/YYYY')
            using errcode = 'P0001';
        end if;
      end if;
    end if;
  end if;

  -- Lines.
  v_what := case v_mode when 'category' then 'fabric category' when 'shade' then 'shade group' else 'process' end;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Enter a rate for at least one %', v_what using errcode = 'P0001';
  end if;
  for e in select value as l from jsonb_array_elements(p_lines) loop
    v_key := e.l->>'key';
    if v_mode = 'shade' then
      if v_key is null or v_key not in ('white_bleach', 'light_pastels', 'medium_brights', 'dark_extra_dark', 'special_melange') then
        raise exception 'Every line needs its %', v_what using errcode = 'P0001';
      end if;
    else
      if coalesce(v_key, '') !~ c_uuid then
        raise exception 'Every line needs its %', v_what using errcode = 'P0001';
      end if;
      v_key := v_key::uuid::text;   -- one spelling, so a match by key cannot miss on case
    end if;
    if v_key = any (v_keys) then
      raise exception 'A % is on this confirmation twice', v_what using errcode = 'P0001';
    end if;
    v_keys := v_keys || v_key;
    v_rate := case when jsonb_typeof(e.l->'basic_rate') = 'number' then (e.l->>'basic_rate')::numeric end;
    if v_rate is null or not (v_rate > 0) then
      raise exception 'Every Basic Rate must be more than 0' using errcode = 'P0001';
    end if;
    v_gst := case when jsonb_typeof(e.l->'gst_rate_pct') = 'number' then (e.l->>'gst_rate_pct')::numeric end;
    if v_gst is null or not (v_gst >= 0 and v_gst <= 28) then
      raise exception 'GST %% must be between 0 and 28' using errcode = 'P0001';
    end if;
  end loop;

  if p_id is null then
    insert into public.process_rate_confirmations
      (vendor_id, pricing_mode, validity, sales_order_id, valid_until, confirmed_on, remarks)
    values (v_vendor, v_mode, v_validity, v_so, v_until, v_on, v_remarks)
    returning id into v_id;
  else
    v_id := cur.id;
    update public.process_rate_confirmations
       set vendor_id = v_vendor, pricing_mode = v_mode, validity = v_validity, sales_order_id = v_so,
           valid_until = v_until, confirmed_on = v_on, remarks = v_remarks
     where id = v_id;

    -- Removed keys (and every line of another mode, if the mode changed) go.
    delete from public.process_rate_confirmation_lines l
     where l.confirmation_id = v_id
       and coalesce(case v_mode when 'category' then l.category_id::text
                                when 'shade' then l.shade_group
                                else l.process_id::text end, '') <> all (v_keys);
  end if;

  -- Kept keys are updated in place (only when something changed); new keys are inserted.
  for e in select value as l, ordinality as n from jsonb_array_elements(p_lines) with ordinality loop
    v_key := case when v_mode = 'shade' then e.l->>'key' else (e.l->>'key')::uuid::text end;
    -- At the columns' own scale, so an unchanged rate compares equal and is not rewritten.
    v_rate := round((e.l->>'basic_rate')::numeric, 2);
    v_gst := round((e.l->>'gst_rate_pct')::numeric, 2);
    update public.process_rate_confirmation_lines l
       set sno = e.n, basic_rate = v_rate, gst_rate_pct = v_gst
     where l.confirmation_id = v_id
       and case v_mode when 'category' then l.category_id::text
                       when 'shade' then l.shade_group
                       else l.process_id::text end = v_key
       and (l.sno, l.basic_rate, l.gst_rate_pct) is distinct from (e.n::int, v_rate, v_gst);
    if not found and not exists (
         select 1 from public.process_rate_confirmation_lines l
          where l.confirmation_id = v_id
            and case v_mode when 'category' then l.category_id::text
                            when 'shade' then l.shade_group
                            else l.process_id::text end = v_key) then
      insert into public.process_rate_confirmation_lines
        (confirmation_id, sno, category_id, shade_group, process_id, basic_rate, gst_rate_pct)
      values (v_id, e.n,
              case when v_mode = 'category' then v_key::uuid end,
              case when v_mode = 'shade' then v_key end,
              case when v_mode = 'process' then v_key::uuid end,
              v_rate, v_gst);
    end if;
  end loop;
  return v_id;
end;
$function$;
revoke all on function public.rate_confirmation_save(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.rate_confirmation_save(uuid, jsonb, jsonb) to authenticated;
comment on function public.rate_confirmation_save(uuid, jsonb, jsonb) is
  'Rate Confirmation save (0876): create (p_id null) or update; lines matched by key and updated in place so their ids (and 0875 links) survive. The lock trigger still refuses a used card.';

-- 6. Revise — a copy of the card as REV-n, effective from a date. Allowed used or not. -----------
create or replace function public.rate_confirmation_revise(p_id uuid, p_effective date)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  s record;
  v_root uuid;
  v_root_code text;
  v_rev int;
  v_id uuid;
begin
  if not public.has_permission('stores', 'create') then
    raise exception 'You do not have permission to revise job-work rates' using errcode = '42501';
  end if;
  select * into s from public.process_rate_confirmations where id = p_id;
  if not found then
    raise exception 'Rate confirmation not found' using errcode = 'P0002';
  end if;
  if p_effective is null then
    raise exception 'Enter the Effective From date' using errcode = 'P0001';
  end if;
  if p_effective < v_today then
    raise exception 'Effective From cannot be before today (%)', to_char(v_today, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;
  if p_effective < s.confirmed_on then
    raise exception 'Effective From cannot be before % was confirmed (%)', coalesce(s.code, 'the card it revises'),
      to_char(s.confirmed_on, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;
  if s.valid_until is not null and s.valid_until < p_effective then
    raise exception '% is valid only until % — a revision from % would never be in force', coalesce(s.code, 'This card'),
      to_char(s.valid_until, 'DD/MM/YYYY'), to_char(p_effective, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;

  v_root := coalesce(s.revision_of, s.id);
  -- One revision number at a time per chain.
  select code into v_root_code from public.process_rate_confirmations where id = v_root for update;
  select coalesce(max(rev_no), 0) + 1 into v_rev
    from public.process_rate_confirmations where revision_of = v_root;

  insert into public.process_rate_confirmations
    (code, vendor_id, pricing_mode, validity, sales_order_id, valid_until, confirmed_on, remarks, revision_of, rev_no)
  values
    (v_root_code || '-REV-' || lpad(v_rev::text, 2, '0'), s.vendor_id, s.pricing_mode, s.validity, s.sales_order_id,
     s.valid_until, p_effective, s.remarks, v_root, v_rev)
  returning id into v_id;

  insert into public.process_rate_confirmation_lines
    (confirmation_id, sno, category_id, shade_group, process_id, basic_rate, gst_rate_pct)
  select v_id, l.sno, l.category_id, l.shade_group, l.process_id, l.basic_rate, l.gst_rate_pct
    from public.process_rate_confirmation_lines l
   where l.confirmation_id = s.id
   order by l.sno;
  return v_id;
end;
$function$;
revoke all on function public.rate_confirmation_revise(uuid, date) from public, anon;
grant execute on function public.rate_confirmation_revise(uuid, date) to authenticated;
comment on function public.rate_confirmation_revise(uuid, date) is
  'Rate card revision (0876): copies a card (header + lines) as <root code>-REV-nn with Confirmed On = p_effective (today or later, not before the source). No MD approval (R1).';

-- 7. processing_delivery_delete — LIVE BODY (pg_proc 2026-11-19, = 0873); only the GRN refusal ----
--    changes: it names the delivery's DC code(s) as well as the GRN.
create or replace function public.processing_delivery_delete(p_order_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  o record;
  v_dc uuid;
  v_dcs uuid[];
  v_codes text;
  v_dc_codes text;
begin
  if not public.has_permission('stores', 'delete') then
    raise exception 'You do not have permission to delete a processing delivery' using errcode = '42501';
  end if;
  select * into o from public.process_orders where id = p_order_id for update;
  if not found or o.process_type = 'knitting' then
    raise exception 'Processing delivery not found' using errcode = 'P0002';
  end if;
  if not public.is_current_location(o.location_id) then
    raise exception 'A processing delivery is deleted in its own unit — switch unit in the top bar' using errcode = '42501';
  end if;
  if o.status = 'draft' and o.rate_approval = 'pending' then
    raise exception '% is waiting for the MD''s rate approval — wait for the answer, then delete', coalesce(o.code, 'This delivery')
      using errcode = 'P0001';
  end if;

  select string_agg(coalesce(r.code, 'a GRN'), ', ' order by r.created_at desc) into v_codes
    from public.dc_receipts r where r.process_order_id = o.id;
  if v_codes is not null then
    select string_agg(distinct coalesce(d.code, 'a DC'), ', ') into v_dc_codes
      from public.delivery_challans d
     where d.status <> 'cancelled'
       and (d.process_order_id = o.id
            or d.id in (select x.delivery_challan_id from public.dc_line_items x
                          join public.process_order_lines pol on pol.id = x.process_order_line_id
                         where pol.process_order_id = o.id));
    raise exception 'Cannot delete Processing DC %. Linked Processing GRN % exists — delete the Processing GRN first.',
      case when v_dc_codes is not null then v_dc_codes || ' (' || coalesce(o.code, '') || ')' else coalesce(o.code, '') end,
      v_codes using errcode = 'P0001';
  end if;
  if o.status = 'closed' then
    raise exception 'Cannot delete Processing DC %. It is closed and its balance was written off', coalesce(o.code, '')
      using errcode = 'P0001';
  end if;

  select array_agg(distinct x.delivery_challan_id) into v_dcs
    from public.dc_line_items x join public.process_order_lines pol on pol.id = x.process_order_line_id
   where pol.process_order_id = o.id;
  v_dcs := coalesce(v_dcs, '{}') || coalesce((select array_agg(id) from public.delivery_challans where process_order_id = o.id), '{}');
  if exists (select 1 from public.dc_line_items x
              where x.delivery_challan_id = any (v_dcs)
                and (x.process_order_line_id is null
                     or x.process_order_line_id not in (select id from public.process_order_lines where process_order_id = o.id))) then
    raise exception 'A DC on % also carries another delivery''s lines — it cannot be deleted', coalesce(o.code, 'this delivery')
      using errcode = 'P0001';
  end if;
  for v_dc in select id from public.delivery_challans where id = any (v_dcs) and status = 'issued' order by created_at desc loop
    perform public.processing_dc_undo(v_dc);
  end loop;
  if exists (select 1 from public.delivery_challans where id = any (v_dcs) and status not in ('draft', 'cancelled')) then
    raise exception 'Cannot delete Processing DC %. A DC on it could not be taken back', coalesce(o.code, '') using errcode = 'P0001';
  end if;
  delete from public.delivery_challans where id = any (v_dcs);
  delete from public.process_orders where id = o.id;
  return o.code;
end;
$function$;
revoke all on function public.processing_delivery_delete(uuid) from public, anon;
grant execute on function public.processing_delivery_delete(uuid) to authenticated;
