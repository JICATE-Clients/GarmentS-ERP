-- 0854 · MAKING A CHANNEL PRIVATE KEEPS ONLY THE PEOPLE CHOSEN
--
-- User 2026-11-17 (artifact "Pulse Private Who Stays"): #test was created
-- public, so 0850 added all 36 people; making it private kept all 36. Now
-- Make private asks WHO STAYS (only the caller ticked to start) and everyone
-- else is taken out, the same soft removal comm_remove_member does
-- (removed_at / removed_by), so they lose the channel and its history.
--
-- p_keep: the people who stay. The caller always stays, as an owner (0852).
-- NULL keeps everyone (0851/0852 behaviour, for any old caller). Ignored when
-- making a channel public — that still adds everyone back.
--
-- Body is 0852's, plus the take-out and a system message naming who stayed.
-- The 2-argument function is dropped so the 3-argument one is not ambiguous.

drop function if exists public.comm_set_channel_visibility(uuid, text);

create or replace function public.comm_set_channel_visibility(p_conv uuid, p_visibility text, p_keep uuid[] default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_me      uuid := public.comm_actor();
  c         public.comm_conversations%rowtype;
  v_who     text;
  v_others  uuid[];
  v_at      timestamptz;
  v_out     int := 0;
  v_stayed  text[];
  v_stay_n  int := 0;
  v_note    text;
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

  if p_visibility = 'private' then
    -- 0852: the person making it private keeps it, as an owner.
    insert into public.comm_members (conversation_id, user_id, role, added_by)
    values (p_conv, v_me, 'owner', v_me)
    on conflict (conversation_id, user_id) do update
       set removed_at = null, removed_by = null, role = 'owner',
           joined_at = case when public.comm_members.removed_at is not null
                            then clock_timestamp() else public.comm_members.joined_at end;

    -- 0854: everyone not chosen is taken out.
    if p_keep is not null then
      update public.comm_members m
         set removed_at = clock_timestamp(), removed_by = v_me
       where m.conversation_id = p_conv and m.removed_at is null
         and m.user_id <> v_me and not (m.user_id = any (p_keep));
      get diagnostics v_out = row_count;

      select count(*), (array_agg(n order by n))[1:5]
        into v_stay_n, v_stayed
        from (select coalesce(nullif(btrim(p.full_name), ''), split_part(coalesce(p.email, ''), '@', 1)) as n
                from public.comm_members m join public.profiles p on p.id = m.user_id
               where m.conversation_id = p_conv and m.removed_at is null and m.user_id <> v_me) s;
    end if;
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
  v_who := coalesce(v_who, 'Someone');

  if p_visibility = 'public' then
    v_note := v_who || ' made this channel public. Everyone in the company was added.';
  elsif v_out = 0 then
    v_note := v_who || ' made this channel private. Only members can see it now.';
  else
    v_note := v_who || ' made this channel private. '
      || case when v_stay_n = 0 then ''
              else array_to_string(v_stayed, ', ')
                   || case when v_stay_n > 5 then ' and ' || (v_stay_n - 5) || ' others' else '' end
                   || ' stayed; ' end
      || v_out || case when v_out = 1 then ' person was' else ' people were' end || ' taken out.';
  end if;

  insert into public.comm_messages (conversation_id, author_id, kind, body)
  values (p_conv, null, 'system', v_note)
  returning created_at into v_at;
  update public.comm_conversations set last_message_at = v_at where id = p_conv;

  return true;
end $$;
revoke all on function public.comm_set_channel_visibility(uuid, text, uuid[]) from public, anon;
grant execute on function public.comm_set_channel_visibility(uuid, text, uuid[]) to authenticated;
