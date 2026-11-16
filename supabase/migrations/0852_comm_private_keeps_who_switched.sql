-- 0852 · WHOEVER MAKES A CHANNEL PRIVATE STAYS IN IT
--
-- User 2026-11-16 (artifact "Private Channel Stays Visible", option A): a
-- channel made private vanished from the list of the person who changed it,
-- and its link answered "We couldn't find that record".
--
-- Why: 0851 lets a PUBLIC channel's visibility be changed by its owner OR by a
-- governing workspace admin (comm_channel_can 'rename', which on a public
-- channel treats a workspace admin as owner even when they never joined). A
-- PRIVATE channel is readable only by its members (comm_can_read_at). So an
-- admin who was not a member made it private and was outside it the same
-- instant — the channel, its members and messages were all intact.
--
-- Fix: making a channel private now adds the caller as an OWNER in the same
-- statement (or reinstates them, if they had left). Nothing else changes:
-- other people's private channels stay hidden, as before.
--
-- Body is 0851's; the only addition is the "keep the caller" insert.

create or replace function public.comm_set_channel_visibility(p_conv uuid, p_visibility text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_me     uuid := public.comm_actor();
  c        public.comm_conversations%rowtype;
  v_who    text;
  v_others uuid[];
  v_at     timestamptz;
begin
  if coalesce(p_visibility, '') not in ('public', 'private') then
    raise exception 'Choose public or private.' using errcode = '22023';
  end if;
  select * into c from public.comm_conversations where id = p_conv and kind = 'channel' for update;
  if c.id is null or not public.comm_can_read_at(p_conv, null) then
    raise exception 'That channel was not found.' using errcode = '22023';
  end if;
  if not public.comm_channel_can(p_conv, 'rename') then
    raise exception 'Only the channel''s owner can change who can see it.' using errcode = '42501';
  end if;
  if c.is_archived then
    raise exception 'This channel is archived. Restore it first.' using errcode = '55000';
  end if;
  if c.visibility = p_visibility then
    return false;
  end if;

  -- 0852: the person making it private keeps it — added as an owner (or
  -- reinstated / promoted) BEFORE the switch, so they are never locked out.
  if p_visibility = 'private' then
    insert into public.comm_members (conversation_id, user_id, role, added_by)
    values (p_conv, v_me, 'owner', v_me)
    on conflict (conversation_id, user_id) do update
       set removed_at = null, removed_by = null, role = 'owner',
           joined_at = case when public.comm_members.removed_at is not null
                            then clock_timestamp() else public.comm_members.joined_at end;
  end if;

  update public.comm_conversations set visibility = p_visibility where id = p_conv;

  if p_visibility = 'public' then
    v_others := public.comm_active_profiles(array(select p.id from public.profiles p), null);
    insert into public.comm_members (conversation_id, user_id, role, added_by)
    select p_conv, u, 'member', v_me from unnest(v_others) u
    on conflict (conversation_id, user_id) do update
       set removed_at = null, removed_by = null, joined_at = clock_timestamp(),
           role = 'member', added_by = excluded.added_by
     where public.comm_members.removed_at is not null;
  end if;

  select coalesce(nullif(btrim(p.full_name), ''), split_part(coalesce(p.email, ''), '@', 1), 'Someone')
    into v_who from public.profiles p where p.id = v_me;
  insert into public.comm_messages (conversation_id, author_id, kind, body)
  values (p_conv, null, 'system',
          coalesce(v_who, 'Someone') || case when p_visibility = 'public'
            then ' made this channel public. Everyone in the company was added.'
            else ' made this channel private. Only members can see it now.' end)
  returning created_at into v_at;
  update public.comm_conversations set last_message_at = v_at where id = p_conv;

  return true;
end $$;
revoke all on function public.comm_set_channel_visibility(uuid, text) from public, anon;
grant execute on function public.comm_set_channel_visibility(uuid, text) to authenticated;
