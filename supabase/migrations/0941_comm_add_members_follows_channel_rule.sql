-- 0941 · CHANNELS: THE ADD RPC FINALLY ASKS THE CHANNEL RULE
--
-- User 2026-11-28 (screenshot: "Add people to #Erp_dc_production" → "Only the
-- owners or admins can add people."): "private layum channel irukka persons add
-- vera person aa add panni mudiyanum".
--
-- WHY IT REFUSED: that sentence exists in exactly one place — 0737's
-- comm_add_members, which asked comm_can_manage (owner / admin / communication
-- edit). 0836 and 0856 re-created the function to ask
-- comm_channel_can('add_members') for a channel, but the live database is still
-- answering with 0737's text, so those two never reached it. 0935 / 0939 / 0940
-- only re-create comm_channel_can — which is why the SCREEN offered Add (it asks
-- the ability) and the DATABASE refused it (the RPC never asked).
--
-- RULE (unchanged, 0939/0940): any member of a channel, public or private, can
-- add a person; archived channels take nobody; "Add <department> members"
-- stays the owner's; groups stay the creator's (0856).
--
-- STANDALONE: repeats 0940's comm_channel_can and 0856's comm_add_members, so
-- running 0941 alone is enough on a database where 0836–0940 never ran.
--
-- ROLLBACK: re-run 0856 (the add RPC) — never 0737, which would undo 0856's
-- group rule too.

-- 1. The ability. Body is 0940's, byte for byte.
create or replace function public.comm_channel_can(p_conv uuid, p_action text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_me     uuid := auth.uid();
  c        public.comm_conversations%rowtype;
  v_role   text;
  v_owner  boolean;
  v_real   boolean;  -- 0940: the channel's own owner, never a workspace admin
begin
  if v_me is null then return false; end if;
  select * into c from public.comm_conversations where id = p_conv and kind = 'channel';
  if c.id is null then return false; end if;
  if public.comm_workspace_blocked(v_me) then return false; end if;

  select m.role into v_role from public.comm_members m
   where m.conversation_id = p_conv and m.user_id = v_me and m.removed_at is null;
  v_role := coalesce(v_role, '');

  v_real  := v_role = 'owner';
  v_owner := v_role = 'owner'
          or (c.visibility = 'public' and coalesce(public.comm_workspace_governs(v_me), false));

  return case p_action
    when 'edit_info'          then v_owner or v_role = 'admin'
    when 'rename'             then v_owner
    -- 0939: any member of ANY channel, private included.
    when 'add_members'        then (v_owner or v_role <> '') and not c.is_archived
    when 'add_department'     then v_owner and not c.is_archived
    when 'remove_members'     then v_real or v_role = 'admin'
    when 'remove_privileged'  then v_real
    when 'set_roles'          then v_real
    when 'transfer'           then v_real
    when 'archive'            then v_owner
    when 'join'               then v_role = '' and c.visibility = 'public' and not c.is_archived
    when 'leave'              then v_role <> ''
    when 'preferences'        then v_role <> ''
    else false
  end;
end $$;
revoke all on function public.comm_channel_can(uuid, text) from public, anon, authenticated;

-- 2. Add people. Body is 0856's; only the channel refusal is reworded, since
--    "owner" is no longer who may add.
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
      raise exception 'Only members of this channel can add people.' using errcode = '42501';
    end if;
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

-- Verify from the catalog (AGENTS.md "Function grants") — and that the live
-- body is really the new one, since a body that never landed is this bug.
do $$
begin
  if has_function_privilege('anon', 'public.comm_add_members(uuid, uuid[])', 'EXECUTE') then
    raise exception '0941: comm_add_members is executable by anon';
  end if;
  if has_function_privilege('anon', 'public.comm_channel_can(uuid, text)', 'EXECUTE') then
    raise exception '0941: comm_channel_can is executable by anon';
  end if;
  if position('comm_channel_can' in pg_get_functiondef('public.comm_add_members(uuid, uuid[])'::regprocedure)) = 0 then
    raise exception '0941: comm_add_members still does not ask comm_channel_can';
  end if;
end $$;
