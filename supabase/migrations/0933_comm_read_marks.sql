-- 0933 · PULSE: WHEN A MESSAGE WAS READ
-- (user 2026-11-23, artifact "Pulse: Message Info Read Time", option A)
--
-- comm_members.last_read_at says WHETHER someone has read a message and moves
-- on every visit, so it cannot say WHEN they first did. This keeps that answer
-- without a row per message per person:
--
--   comm_read_marks: "at read_at, this person read everything in the chat
--   after read_from, up to and including read_until"
--
-- A message's read time is the earliest mark whose range holds it.
--
-- THE RANGE HAS TWO ENDS ON PURPOSE. With only read_until, a message read last
-- month would fall inside the first mark written after this migration and
-- report today as its read time. With read_from it falls in no mark, and Message
-- Info says "Time not recorded", which is true.
--
-- A MOVE OF THE MARKER IS NOT ALWAYS A READ. Skipped here:
--   * Delete chat (0810), which stamps cleared_at;
--   * Clear chat (0838), which hides every message first, so nothing in the
--     range is still visible to the person;
--   * a move with no message from anyone else in the range (opening a chat with
--     nothing new), which is also what keeps this table small;
--   * Mark as unread (0810), which moves the marker backwards. Reading again
--     adds a later mark and the earliest one still wins: the FIRST read.
--
-- A TRIGGER, NOT NEW FUNCTION BODIES (0871's rule: a copied body can lose a guard).
--
-- ONLY THE SENDER CAN ASK. The table has no policy, so it is reachable only
-- through comm_message_read_times, which answers for the caller's own message.
--
-- ROLLBACK:
--   drop function if exists public.comm_message_read_times(uuid);
--   drop trigger if exists trg_comm_read_mark on public.comm_members;
--   drop function if exists public.comm_read_mark_touch();
--   drop table if exists public.comm_read_marks;

-- 1 ── the marks ───────────────────────────────────────────────────────────────
create table if not exists public.comm_read_marks (
  id              bigint generated always as identity primary key,
  conversation_id uuid not null references public.comm_conversations(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  read_from       timestamptz not null,
  read_until      timestamptz not null,
  read_at         timestamptz not null default clock_timestamp(),
  check (read_until > read_from)
);

create index if not exists comm_read_marks_lookup
  on public.comm_read_marks (conversation_id, read_until, read_from);
create index if not exists comm_read_marks_user
  on public.comm_read_marks (user_id);

alter table public.comm_read_marks enable row level security;
revoke all on table public.comm_read_marks from public, anon, authenticated;

comment on table public.comm_read_marks is
  'When a member read a range of a chat (0933). location-scope: exempt -- Pulse is not unit-scoped; no policy, read only through comm_message_read_times.';

-- 2 ── the trigger ─────────────────────────────────────────────────────────────
create or replace function public.comm_read_mark_touch()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_from timestamptz := coalesce(old.last_read_at, old.joined_at);
begin
  if new.cleared_at is distinct from old.cleared_at or new.last_read_at <= v_from then
    return null;
  end if;

  if exists (
    select 1 from public.comm_messages m
     where m.conversation_id = new.conversation_id
       and m.created_at > v_from
       and m.created_at <= new.last_read_at
       and m.author_id is distinct from new.user_id
       and not exists (
         select 1 from public.comm_hidden h
          where h.user_id = new.user_id and h.message_id = m.id
       )
  ) then
    insert into public.comm_read_marks (conversation_id, user_id, read_from, read_until)
    values (new.conversation_id, new.user_id, v_from, new.last_read_at);
  end if;

  return null;
end $$;

revoke all on function public.comm_read_mark_touch() from public, anon, authenticated;

drop trigger if exists trg_comm_read_mark on public.comm_members;
create trigger trg_comm_read_mark
  after update of last_read_at on public.comm_members
  for each row
  when (new.last_read_at is not null and old.last_read_at is distinct from new.last_read_at)
  execute function public.comm_read_mark_touch();

-- 3 ── the one way to read them ────────────────────────────────────────────────
create or replace function public.comm_message_read_times(p_message uuid)
returns table (user_id uuid, read_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.user_id, min(r.read_at)
    from public.comm_messages m
    join public.comm_read_marks r
      on r.conversation_id = m.conversation_id
     and r.read_from < m.created_at
     and r.read_until >= m.created_at
     and r.user_id <> m.author_id
   where m.id = p_message
     and m.author_id = public.comm_actor()
     and public.comm_is_member(m.conversation_id)
   group by r.user_id;
$$;

revoke all on function public.comm_message_read_times(uuid) from public, anon;
grant execute on function public.comm_message_read_times(uuid) to authenticated;

-- Verify from the catalog (AGENTS.md "Function grants").
do $$
begin
  if has_function_privilege('anon', 'public.comm_message_read_times(uuid)', 'EXECUTE') then
    raise exception '0933: comm_message_read_times is executable by anon';
  end if;
  if has_function_privilege('anon', 'public.comm_read_mark_touch()', 'EXECUTE') then
    raise exception '0933: comm_read_mark_touch is executable by anon';
  end if;
  if has_table_privilege('authenticated', 'public.comm_read_marks', 'SELECT') then
    raise exception '0933: comm_read_marks is readable directly';
  end if;
end $$;
