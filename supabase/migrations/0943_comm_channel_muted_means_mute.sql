-- 0943 · CHANNELS: "MUTED" MEANS "MUTE AND HIDE", NOTHING ELSE
--
-- User 2026-11-28 (screenshot 12.22.10: every channel greyed with a crossed-out
-- bell — "yen ellaroda channels um mute aagirukku … avanga kudutha mattum than
-- irukkanum"), then "apply" on artifact "Every Channel Muted".
--
-- WHY: 0942 moved every channel member to 'mentions'. Since 0751 the old
-- `muted` flag follows `notify_level <> 'all'`, so that switched `muted` on for
-- everyone, and the app version still running greys any chat with `muted` on.
--
-- NOW, FOR A CHANNEL ONLY, `muted` = (notify_level = 'none'):
--   1. every existing channel membership is brought in line;
--   2. 0942's new-member default starts on 'mentions' with muted OFF;
--   3. comm_set_conversation_prefs (the 🔔 and Channel info) keeps it in line;
--   4. comm_set_muted (an old app's Mute / Unmute) mutes a channel as
--      'none' and unmutes it to 'mentions', never to 'all'.
-- DMs and groups keep 0751's rule (muted = not 'all'). No one's level changes.
--
-- Safe before or after the new app (commit da9f1cde) is deployed: the old app
-- reads `muted`, the new one reads the level, and they now agree. Nothing about
-- who is alerted changes — lib/comms/notify.ts reads `notify_level` for
-- channels and `muted` only for DMs and groups.
--
-- STANDALONE: if 0942 has not run, step 2's function is created unattached and
-- step 1 simply un-mutes any 'mentions' channel member.
-- ROLLBACK: re-run 0751's two functions and 0942's trigger function.

-- 1. Existing channel memberships.
update public.comm_members m
   set muted = (m.notify_level = 'none')
  from public.comm_conversations c
 where c.id = m.conversation_id
   and c.kind = 'channel'
   and m.muted is distinct from (m.notify_level = 'none');

-- 2. New channel members: 'mentions', not muted. Body is 0942's, muted flipped.
create or replace function public.comm_members_channel_notify_default()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.notify_level = 'all'
     and exists (select 1 from public.comm_conversations c where c.id = new.conversation_id and c.kind = 'channel') then
    new.notify_level := 'mentions';
    new.muted := false;
  end if;
  return new;
end $$;
revoke all on function public.comm_members_channel_notify_default() from public, anon, authenticated;

-- 3. The 🔔. Body is 0751's; `muted` now depends on the conversation's kind.
create or replace function public.comm_set_conversation_prefs(
  p_conv uuid, p_pinned boolean default null, p_notify_level text default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.comm_actor();
  v_channel boolean;
begin
  if p_notify_level is not null and p_notify_level not in ('all', 'mentions', 'none') then
    raise exception 'Choose all messages, mentions only, or nothing.' using errcode = '22023';
  end if;
  select c.kind = 'channel' into v_channel from public.comm_conversations c where c.id = p_conv;
  update public.comm_members
     set pinned_at = case when p_pinned is null then pinned_at
                          when p_pinned then coalesce(pinned_at, clock_timestamp())
                          else null end,
         notify_level = coalesce(p_notify_level, notify_level),
         -- 0943: a channel is muted only on 'none'; a DM or group on anything but 'all'.
         muted = case when coalesce(v_channel, false)
                      then coalesce(p_notify_level, notify_level) = 'none'
                      else coalesce(p_notify_level, notify_level) <> 'all' end
   where conversation_id = p_conv and user_id = v_me and removed_at is null;
  if not found then
    raise exception 'Join the conversation first.' using errcode = '42501';
  end if;
end $$;
revoke all on function public.comm_set_conversation_prefs(uuid, boolean, text) from public, anon;
grant execute on function public.comm_set_conversation_prefs(uuid, boolean, text) to authenticated;

-- 4. Mute / Unmute. Body is 0751's; a channel mutes to 'none' and unmutes to 'mentions'.
create or replace function public.comm_set_muted(p_conv uuid, p_muted boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.comm_actor();
  v_channel boolean;
begin
  select c.kind = 'channel' into v_channel from public.comm_conversations c where c.id = p_conv;
  update public.comm_members
     set muted = coalesce(p_muted, false),
         notify_level = case
                          when coalesce(v_channel, false)
                            then case when coalesce(p_muted, false) then 'none' else 'mentions' end
                          when coalesce(p_muted, false)
                            then case when notify_level = 'all' then 'mentions' else notify_level end
                          else 'all' end
   where conversation_id = p_conv and user_id = v_me and removed_at is null;
  if not found then
    raise exception 'You are not a member of this conversation.' using errcode = '42501';
  end if;
end $$;
revoke all on function public.comm_set_muted(uuid, boolean) from public, anon;
grant execute on function public.comm_set_muted(uuid, boolean) to authenticated;

-- Verify from the catalog (AGENTS.md "Function grants") and the data.
do $$
begin
  if has_function_privilege('anon', 'public.comm_set_conversation_prefs(uuid, boolean, text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.comm_set_muted(uuid, boolean)', 'EXECUTE')
     or has_function_privilege('anon', 'public.comm_members_channel_notify_default()', 'EXECUTE') then
    raise exception '0943: a function is executable by anon';
  end if;
  if exists (
    select 1 from public.comm_members m join public.comm_conversations c on c.id = m.conversation_id
     where c.kind = 'channel' and m.muted is distinct from (m.notify_level = 'none')
  ) then
    raise exception '0943: a channel membership is muted without Mute and hide';
  end if;
end $$;
