-- 0942 · CHANNELS: THE 🔔 CHOICES DO WHAT THEY SAY
--
-- User 2026-11-28 (screenshot of the channel bell: "this is not working"), then
-- "apply a" on artifact "Channel Notify Fix" (option A).
--
-- WHAT WAS WRONG: "All new posts" — everyone's level — sent nothing, because
-- lib/comms/notify.ts stopped for every channel after the @mention alerts (the
-- 0737 rule "a channel is read when you choose to, not pushed"). The app now
-- alerts a channel member on "all" for new posts (one unread alert per
-- channel), so this file moves everyone to SLACK'S DEFAULT first, which is
-- exactly what they got before: alerts on @mentions only.
--
--   1. Existing channel members on 'all' → 'mentions'. `muted` follows as
--      0751's comm_set_conversation_prefs keeps it (level <> 'all'); the list no
--      longer greys a channel by `muted` — only by 'none' (Mute and hide).
--   2. New channel members start on 'mentions' (a BEFORE INSERT trigger: the
--      column default is shared with DMs and groups, which stay 'all'). Every
--      path that adds a member — create, join, add people, a department, a
--      community — inserts, so one trigger covers them all. A re-add (the
--      ON CONFLICT update in comm_add_members) keeps the person's old level.
--   3. The new alert 'comms.channel_post' is seeded (switchable by an admin in
--      Administration ▸ System ▸ Notifications, push on).
--   4. Reading a chat clears its channel-post alert too (artifact "Pulse Alerts
--      Fix"). 0871's trigger cleared only DM and @mention alerts, and Pulse
--      sends one unread alert per chat — so a followed channel would alert once
--      and then never again. Body is 0871's, with 'comms.channel_post' added.
--      (The app also clears them itself on mark-read: lib/comms/actions.ts.)
--
-- DMs and groups are untouched. Anyone can pick "All new posts" on a channel
-- again from its 🔔 or Channel info.
--
-- ROLLBACK: drop the trigger; the level change is a choice each person can undo.
--
-- SUPERSEDED IN PART BY 0943: setting `muted = true` here greyed every channel
-- in the app version then running. 0943 makes a channel's `muted` mean only
-- 'none' (Mute and hide) — run it after this file.

-- 1. Everyone's channels to "Just mentions" (what they actually received until now).
update public.comm_members m
   set notify_level = 'mentions',
       muted = true
  from public.comm_conversations c
 where c.id = m.conversation_id
   and c.kind = 'channel'
   and m.notify_level = 'all';

-- 2. New channel members start on "Just mentions".
create or replace function public.comm_members_channel_notify_default()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.notify_level = 'all'
     and exists (select 1 from public.comm_conversations c where c.id = new.conversation_id and c.kind = 'channel') then
    new.notify_level := 'mentions';
    new.muted := true;
  end if;
  return new;
end $$;
revoke all on function public.comm_members_channel_notify_default() from public, anon, authenticated;

drop trigger if exists trg_comm_members_channel_notify_default on public.comm_members;
create trigger trg_comm_members_channel_notify_default
  before insert on public.comm_members
  for each row execute function public.comm_members_channel_notify_default();

-- 3. The alert for a new post in a channel followed on "All new posts".
insert into public.notification_event_settings (event_key, mandatory, push, fallback_to_admins) values
  ('comms.channel_post', false, true, false)
on conflict (event_key) do nothing;

-- 4. Reading a chat clears its channel-post alert. 0871's body, one key added.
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
       and n.event_key in ('comms.direct_message', 'comms.mention', 'comms.channel_post')
       and (v_fully_read or n.created_at <= new.last_read_at);
  end if;

  return null;
end $$;

revoke all on function public.comm_read_sync_touch() from public, anon;

-- Verify from the catalog (AGENTS.md "Function grants").
do $$
begin
  if has_function_privilege('anon', 'public.comm_members_channel_notify_default()', 'EXECUTE') then
    raise exception '0942: comm_members_channel_notify_default is executable by anon';
  end if;
  if exists (
    select 1 from public.comm_members m join public.comm_conversations c on c.id = m.conversation_id
     where c.kind = 'channel' and m.notify_level = 'all' and m.removed_at is null
  ) then
    raise exception '0942: a channel member is still on all';
  end if;
end $$;
