-- 0871 · PULSE: READ ON ONE DEVICE, READ ON EVERY DEVICE
-- (user 2026-11-18, artifact "Pulse Read Sync", option A + C)
--
-- A person signed in on a laptop, an office PC and a phone reads a chat on the
-- laptop. The read marker (comm_members.last_read_at) was already per PERSON,
-- so the server knew; the other two devices were never told and kept showing
-- "1 unread", the bell kept its "New message from …" alert, and the phone kept
-- the push in its tray.
--
-- WHY NOT JUST PUBLISH comm_members. 0737 kept it out of Realtime on purpose:
-- comm_members_read lets every member read every member row of the chat, so a
-- published row would stream each person's last_read_at live to everyone in
-- the conversation — a read receipt nobody opted into. So the signal goes
-- through a table of its own whose rows only their owner can read:
--
--   comm_read_sync (user_id PK, conversation_id, last_read_at, changed_at)
--
-- ONE ROW PER PERSON, upserted by a trigger whenever any of their read markers
-- moves (forward on read, back on 0810's Mark as unread). Every device of that
-- person subscribes to UPDATE/INSERT on their own row and refreshes; the row
-- also says WHICH chat, so a device can close that chat's push notifications.
--
-- A TRIGGER, NOT A NEW comm_mark_read BODY. Opening a chat, the list's "Mark as
-- read", Mentions' mark-read, Mark as unread and Delete chat for me all move
-- the same column; the trigger sees every one of them, and no existing function
-- is re-created (0810's rule: a copied body can lose a guard).
--
-- THE BELL. When the marker moves FORWARD the same trigger marks the person's
-- own unread Pulse alerts for that chat read (comms.direct_message and
-- comms.mention, href /comms/c/<id>). If nothing from anyone else is newer than
-- the marker the chat is fully read and all its alerts clear; otherwise only
-- alerts no newer than the marker do. The bell already listens for UPDATE on
-- notifications (lib/notifications/use-notifications.ts), so every device's
-- bell follows by itself.
--
-- ROLLBACK:
--   drop trigger if exists trg_comm_read_sync on public.comm_members;
--   drop function if exists public.comm_read_sync_touch();
--   alter publication supabase_realtime drop table public.comm_read_sync;
--   drop table if exists public.comm_read_sync;

-- 1 ── the per-person signal row ───────────────────────────────────────────────
create table if not exists public.comm_read_sync (
  user_id         uuid primary key references public.profiles(id) on delete cascade,
  conversation_id uuid references public.comm_conversations(id) on delete set null,
  last_read_at    timestamptz,
  changed_at      timestamptz not null default now()
);

alter table public.comm_read_sync enable row level security;

-- Own row only. No insert/update/delete policy: only the trigger writes it.
drop policy if exists comm_read_sync_own on public.comm_read_sync;
create policy comm_read_sync_own on public.comm_read_sync
  for select to authenticated using ((select auth.uid()) = user_id);

revoke all on table public.comm_read_sync from anon;
grant select on table public.comm_read_sync to authenticated;

-- 2 ── the trigger ─────────────────────────────────────────────────────────────
create or replace function public.comm_read_sync_touch()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_href text := '/comms/c/' || new.conversation_id::text;
  v_fully_read boolean;
begin
  insert into public.comm_read_sync (user_id, conversation_id, last_read_at, changed_at)
  values (new.user_id, new.conversation_id, new.last_read_at, clock_timestamp())
  on conflict (user_id) do update
    set conversation_id = excluded.conversation_id,
        last_read_at    = excluded.last_read_at,
        changed_at      = excluded.changed_at;

  -- The bell: only when the marker moved FORWARD (never on Mark as unread).
  if new.last_read_at is not null
     and (old.last_read_at is null or new.last_read_at > old.last_read_at) then
    v_fully_read := not exists (
      select 1 from public.comm_messages m
       where m.conversation_id = new.conversation_id
         and m.kind = 'message'
         and m.deleted_at is null
         and m.author_id is distinct from new.user_id
         and m.created_at > new.last_read_at
    );
    update public.notifications n
       set read_at = clock_timestamp()
     where n.user_id = new.user_id
       and n.read_at is null
       and n.href = v_href
       and n.event_key in ('comms.direct_message', 'comms.mention')
       and (v_fully_read or n.created_at <= new.last_read_at);
  end if;

  return null;
end $$;

revoke all on function public.comm_read_sync_touch() from public, anon;

drop trigger if exists trg_comm_read_sync on public.comm_members;
create trigger trg_comm_read_sync
  after update of last_read_at on public.comm_members
  for each row
  when (old.last_read_at is distinct from new.last_read_at)
  execute function public.comm_read_sync_touch();

-- 3 ── live updates ────────────────────────────────────────────────────────────
do $rt$
begin
  begin
    execute 'alter publication supabase_realtime add table public.comm_read_sync';
  exception when duplicate_object then null;
  end;
end $rt$;
