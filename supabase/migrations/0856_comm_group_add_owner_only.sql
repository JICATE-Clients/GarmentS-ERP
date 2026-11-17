-- 0856 · GROUPS: ONLY THE PERSON WHO MADE THE GROUP ADDS PEOPLE
--
-- User 2026-11-17 (artifact "Pulse Group Add Access"): "entha person group
-- create pandrangalo avnga mattum than members aa add panna mudiyanum". Before,
-- a group's owner OR any group admin could add. Now only its owner (the
-- creator, or whoever 0840 handed ownership to when the creator left). Admins
-- keep remove / rename / archive (comm_can_manage is NOT narrowed).
--
-- Channels are unchanged (0836: owner only). Body is 0836's comm_add_members
-- with the group branch narrowed. Members see a greyed-out Add in the app.

create or replace function public.comm_add_members(p_conv uuid, p_user_ids uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_me    uuid := public.comm_actor();
  v_conv  public.comm_conversations%rowtype;
  v_users uuid[];
  n       integer;
begin
  select * into v_conv from public.comm_conversations where id = p_conv;
  if not found or v_conv.kind = 'direct' then
    raise exception 'People cannot be added to this conversation.' using errcode = '22023';
  end if;
  if v_conv.is_archived then
    raise exception 'This conversation is archived.' using errcode = '55000';
  end if;
  if v_conv.kind = 'channel' then
    if not public.comm_channel_can(p_conv, 'add_members') then
      raise exception 'Only the channel owner can add people.' using errcode = '42501';
    end if;
  -- 0856: a group's OWNER only (was owner or admin), as 0836 did for channels.
  elsif not exists (select 1 from public.comm_members m
                     where m.conversation_id = p_conv and m.user_id = v_me
                       and m.removed_at is null and m.role = 'owner') then
    raise exception 'Only the person who made this group can add people.' using errcode = '42501';
  end if;

  v_users := public.comm_active_profiles(p_user_ids, null);
  if v_conv.kind = 'group' and (
       select count(*) from (
         select m.user_id from public.comm_members m
          where m.conversation_id = p_conv and m.removed_at is null
         union
         select u from unnest(v_users) u
       ) x) > 100 then
    raise exception 'A group can have at most 100 people. Use a channel instead.' using errcode = '22023';
  end if;

  insert into public.comm_members (conversation_id, user_id, role, added_by)
  select p_conv, u, 'member', v_me from unnest(v_users) u
  on conflict (conversation_id, user_id) do update
     set removed_at = null, removed_by = null, joined_at = clock_timestamp(),
         role = 'member', added_by = excluded.added_by
   where public.comm_members.removed_at is not null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.comm_add_members(uuid, uuid[]) from public, anon;
grant execute on function public.comm_add_members(uuid, uuid[]) to authenticated;
