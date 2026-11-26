-- 0934 · ADD A REMINDER ON A MESSAGE
--
-- User 2026-11-23 (artifact "Pulse: Message reminders", option A): any message
-- can be set to come back at a chosen time, as a bell and phone alert that opens
-- it, with a Reminders list offering Snooze, Done and Delete.
--
-- * One reminder per person per message: setting it again moves it.
-- * Private. A person reads only their own rows, and every write goes through a
--   function below. No message text is copied here: the list joins the message
--   as the caller, so one they can no longer read comes back as unavailable.
-- * The 5-minute job (/api/cron/comm-reminders) CLAIMS due rows once, under
--   SKIP LOCKED, so two overlapping runs cannot alert twice.
-- * What the job may say is decided per reminder by the SAME rule the app reads
--   with (comm_message_visible), run as the reminder's owner for that one check.
--   Someone who left the chat is told only that the message is unavailable.
--
-- location-scope: exempt -- a person's own reminder, not a unit's document.
--
-- ROLLBACK: drop the five functions and the table, and delete the
-- 'comms.reminder' row from notification_event_settings.

create table if not exists public.comm_reminders (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  message_id uuid not null references public.comm_messages(id) on delete cascade,
  remind_at  timestamptz not null,
  fired_at   timestamptz,
  done_at    timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  unique (user_id, message_id)
);

create index if not exists ix_comm_reminders_due
  on public.comm_reminders (remind_at)
  where fired_at is null and done_at is null;

create index if not exists ix_comm_reminders_mine
  on public.comm_reminders (user_id, remind_at);

alter table public.comm_reminders enable row level security;

drop policy if exists comm_reminders_own on public.comm_reminders;
create policy comm_reminders_own on public.comm_reminders
  for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.comm_reminders from anon;
revoke insert, update, delete on public.comm_reminders from authenticated;

insert into public.notification_event_settings (event_key, mandatory, push, fallback_to_admins) values
  ('comms.reminder', false, true, false)
on conflict (event_key) do nothing;

-- Set, move or snooze the caller's reminder on a message they can read.
create or replace function public.comm_set_reminder(p_message uuid, p_at timestamptz)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.comm_actor();
  v_id uuid;
begin
  if p_at is null or p_at <= clock_timestamp() then
    raise exception 'Pick a time in the future.' using errcode = '22023';
  end if;
  if p_at > clock_timestamp() + interval '366 days' then
    raise exception 'A reminder can be at most one year ahead.' using errcode = '22023';
  end if;
  if not public.comm_message_visible(p_message)
     or exists (select 1 from public.comm_messages g where g.id = p_message and g.deleted_at is not null) then
    raise exception 'That message is no longer available.' using errcode = '42501';
  end if;
  insert into public.comm_reminders as r (user_id, message_id, remind_at)
  values (v_me, p_message, p_at)
  on conflict (user_id, message_id)
  do update set remind_at = excluded.remind_at, fired_at = null, done_at = null
  returning r.id into v_id;
  return v_id;
end $$;
revoke all on function public.comm_set_reminder(uuid, timestamptz) from public, anon;
grant execute on function public.comm_set_reminder(uuid, timestamptz) to authenticated;

create or replace function public.comm_finish_reminder(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.comm_actor();
begin
  update public.comm_reminders r
     set done_at = clock_timestamp()
   where r.id = p_id and r.user_id = v_me and r.done_at is null;
end $$;
revoke all on function public.comm_finish_reminder(uuid) from public, anon;
grant execute on function public.comm_finish_reminder(uuid) to authenticated;

create or replace function public.comm_delete_reminder(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.comm_actor();
begin
  delete from public.comm_reminders r where r.id = p_id and r.user_id = v_me;
end $$;
revoke all on function public.comm_delete_reminder(uuid) from public, anon;
grant execute on function public.comm_delete_reminder(uuid) to authenticated;

-- The caller's reminders. SECURITY INVOKER: both tables' RLS apply, so a message
-- they can no longer read is `available = false` with nothing about it.
create or replace function public.comm_my_reminders()
returns table (id uuid, message_id uuid, remind_at timestamptz, fired_at timestamptz,
               done_at timestamptz, available boolean)
language sql stable set search_path = '' as $$
  select r.id, r.message_id, r.remind_at, r.fired_at, r.done_at, g.id is not null
    from public.comm_reminders r
    left join public.comm_messages g on g.id = r.message_id
   where r.user_id = (select auth.uid())
     and (r.done_at is null or r.done_at > clock_timestamp() - interval '30 days')
   order by r.remind_at
   limit 300;
$$;
revoke all on function public.comm_my_reminders() from public, anon;
grant execute on function public.comm_my_reminders() to authenticated;

-- The job's claim. Service role only.
create or replace function public.comm_claim_due_reminders(p_limit integer default 200)
returns table (id uuid, user_id uuid, message_id uuid, conversation_id uuid, parent_id uuid,
               remind_at timestamptz, readable boolean, place text)
language plpgsql security definer set search_path = '' as $$
declare
  v_row    record;
  v_claims text := current_setting('request.jwt.claims', true);
  v_lim    integer := least(greatest(coalesce(p_limit, 200), 1), 500);
begin
  for v_row in
    select r.id, r.user_id, r.message_id, r.remind_at,
           g.conversation_id, g.parent_id, g.deleted_at, c.kind, c.name
      from public.comm_reminders r
      join public.comm_messages g on g.id = r.message_id
      join public.comm_conversations c on c.id = g.conversation_id
     where r.fired_at is null and r.done_at is null and r.remind_at <= clock_timestamp()
     order by r.remind_at
     limit v_lim
     for update of r skip locked
  loop
    update public.comm_reminders t set fired_at = clock_timestamp() where t.id = v_row.id;

    perform set_config('request.jwt.claims',
                       jsonb_build_object('sub', v_row.user_id, 'role', 'authenticated')::text, true);
    readable := v_row.deleted_at is null and public.comm_message_visible(v_row.message_id);
    perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);

    id := v_row.id;
    user_id := v_row.user_id;
    remind_at := v_row.remind_at;
    -- Nothing about the message leaves here unless its owner may still read it.
    message_id := case when readable then v_row.message_id end;
    conversation_id := case when readable then v_row.conversation_id end;
    parent_id := case when readable then v_row.parent_id end;
    place := case
      when not readable then null
      when v_row.kind = 'channel' then 'in #' || coalesce(v_row.name, 'channel')
      when v_row.kind = 'group' then 'in ' || coalesce(nullif(btrim(v_row.name), ''), 'a group')
      else 'in a direct message'
    end;
    return next;
  end loop;
end $$;
revoke all on function public.comm_claim_due_reminders(integer) from public, anon, authenticated;
grant execute on function public.comm_claim_due_reminders(integer) to service_role;

do $assert$
declare
  f text;
begin
  foreach f in array array[
    'public.comm_set_reminder(uuid,timestamptz)',
    'public.comm_finish_reminder(uuid)',
    'public.comm_delete_reminder(uuid)',
    'public.comm_my_reminders()',
    'public.comm_claim_due_reminders(integer)'
  ] loop
    if has_function_privilege('anon', f::regprocedure, 'EXECUTE') then
      raise exception '0934: % is executable by anon', f;
    end if;
  end loop;
  if has_function_privilege('authenticated', 'public.comm_claim_due_reminders(integer)'::regprocedure, 'EXECUTE') then
    raise exception '0934: a signed-in user could claim other people''s reminders';
  end if;
  if (select p.prosecdef from pg_proc p where p.oid = 'public.comm_my_reminders()'::regprocedure) then
    raise exception '0934: comm_my_reminders must run as the caller';
  end if;
  if has_table_privilege('authenticated', 'public.comm_reminders', 'INSERT') then
    raise exception '0934: reminders must be written through the functions only';
  end if;
end $assert$;
