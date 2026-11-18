-- 0855 · CHOOSE WHO STAYS IN A CHANNEL THAT IS ALREADY PRIVATE
--
-- User 2026-11-17 (artifact "Pulse Private Cleanup"): #test was created
-- public (0850 added all 36 people) and made private before 0854, so all 36
-- stayed. 0854 asks "who stays" only at the moment of the switch; this lets
-- the owner of an already-private channel do the same afterwards.
--
-- comm_keep_only_members(p_conv, p_keep): everyone active and not in p_keep
-- is taken out (the soft removal comm_remove_member uses). The caller always
-- stays, as an owner (0852). Only on a PRIVATE, non-archived channel, and
-- only by its owner (comm_channel_can 'rename', as 0851). Returns how many
-- were taken out; 0 changes nothing and posts nothing.

create or replace function public.comm_keep_only_members(p_conv uuid, p_keep uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_me      uuid := public.comm_actor();
  c         public.comm_conversations%rowtype;
  v_out     int := 0;
  v_who     text;
  v_stayed  text[];
  v_stay_n  int := 0;
  v_at      timestamptz;
begin
  select * into c from public.comm_conversations where id = p_conv and kind = 'channel' for update;
  if c.id is null or not public.comm_can_read_at(p_conv, null) then
    raise exception 'That channel was not found.' using errcode = '22023';
  end if;
  if not public.comm_channel_can(p_conv, 'rename') then
    raise exception 'Only the channel''s owner can choose who stays.' using errcode = '42501';
  end if;
  if c.is_archived then
    raise exception 'This channel is archived. Restore it first.' using errcode = '55000';
  end if;
  if c.visibility <> 'private' then
    raise exception 'Make the channel private first. A public channel is open to everyone.' using errcode = '55000';
  end if;

  insert into public.comm_members (conversation_id, user_id, role, added_by)
  values (p_conv, v_me, 'owner', v_me)
  on conflict (conversation_id, user_id) do update
     set removed_at = null, removed_by = null, role = 'owner',
         joined_at = case when public.comm_members.removed_at is not null
                          then clock_timestamp() else public.comm_members.joined_at end;

  update public.comm_members m
     set removed_at = clock_timestamp(), removed_by = v_me
   where m.conversation_id = p_conv and m.removed_at is null
     and m.user_id <> v_me and not (m.user_id = any (coalesce(p_keep, '{}'::uuid[])));
  get diagnostics v_out = row_count;
  if v_out = 0 then
    return 0;
  end if;

  select count(*), (array_agg(n order by n))[1:5]
    into v_stay_n, v_stayed
    from (select coalesce(nullif(btrim(p.full_name), ''), split_part(coalesce(p.email, ''), '@', 1)) as n
            from public.comm_members m join public.profiles p on p.id = m.user_id
           where m.conversation_id = p_conv and m.removed_at is null and m.user_id <> v_me) s;

  select coalesce(nullif(btrim(p.full_name), ''), split_part(coalesce(p.email, ''), '@', 1), 'Someone')
    into v_who from public.profiles p where p.id = v_me;

  insert into public.comm_messages (conversation_id, author_id, kind, body)
  values (p_conv, null, 'system',
          coalesce(v_who, 'Someone') || ' changed who is in this private channel. '
          || case when v_stay_n = 0 then ''
                  else array_to_string(v_stayed, ', ')
                       || case when v_stay_n > 5 then ' and ' || (v_stay_n - 5) || ' others' else '' end
                       || ' stayed; ' end
          || v_out || case when v_out = 1 then ' person was' else ' people were' end || ' taken out.')
  returning created_at into v_at;
  update public.comm_conversations set last_message_at = v_at where id = p_conv;

  return v_out;
end $$;
revoke all on function public.comm_keep_only_members(uuid, uuid[]) from public, anon;
grant execute on function public.comm_keep_only_members(uuid, uuid[]) to authenticated;
