-- 0851 · A CHANNEL CAN CHANGE BETWEEN PUBLIC AND PRIVATE
--
-- User 2026-11-16 (artifact "Channel Visibility Switch"): "private aa
-- irukkarathu future la public aa, public aa irukkarathu private la change
-- panna option venum". Until now a channel's visibility was fixed at create
-- ("can't go public later" on the Create Channel form).
--
-- Who: the channel's OWNER — the same test as rename (comm_channel_can
-- 'rename', which for a public channel also lets a governing workspace admin
-- act as owner). So a workspace admin can make a public channel private, but
-- cannot open someone's private channel; only its owner can.
--
-- Private → Public: everyone in the company is added (the same set and the
--   same rule as creating a public channel, 0850). They can read its history,
--   as anyone who joins a public channel can.
-- Public → Private: everyone already in it stays. It drops out of Browse
--   channels, and new people come in only when the owner adds them.
--
-- Each change posts a system line in the channel ("X made this channel
-- public") so members see why the channel changed. Returns FALSE when the
-- channel is already that way (nothing changed), TRUE otherwise.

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
