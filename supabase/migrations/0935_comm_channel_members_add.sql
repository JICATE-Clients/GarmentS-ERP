-- 0935 · CHANNELS: EVERY MEMBER CAN ADD PEOPLE
--
-- User 2026-11-23: "channel la irukka ellaralyum add member kudukka mudiyanum"
-- (artifact "Pulse: Who Can Add Channel Members", option A). This reverses 0836
-- (2026-11-12, owner only) by a later instruction from the same user.
--
-- WHAT THE USER WAS TOLD BEFORE CHOOSING: someone added to a private channel can
-- read its earlier messages (comm_can_read_at does not look at joined_at), and an
-- owner cannot keep one channel closed under this option.
--
-- NOT WIDENED:
--   * PUBLIC channels: still no Add for a plain member. Everyone joins them from
--     Browse channels (user 2026-11-17, artifact "Public Channel Add").
--   * "Add <department> members": still the owner's. One tap brings in a whole
--     department, which is not the "add a person" that was asked for.
--   * Groups (0856), remove, roles, rename and archive.
--   * Archived channels still take nobody.
--
-- comm_add_members is not re-created: it already asks comm_channel_can.
--
-- ROLLBACK: re-run sections 1 and 3 of 0836.

-- 1. The ability. Body is 0836's, with add_members widened.
create or replace function public.comm_channel_can(p_conv uuid, p_action text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_me     uuid := auth.uid();
  c        public.comm_conversations%rowtype;
  v_role   text;
  v_owner  boolean;
begin
  if v_me is null then return false; end if;
  select * into c from public.comm_conversations where id = p_conv and kind = 'channel';
  if c.id is null then return false; end if;
  if public.comm_workspace_blocked(v_me) then return false; end if;

  select m.role into v_role from public.comm_members m
   where m.conversation_id = p_conv and m.user_id = v_me and m.removed_at is null;
  -- '' = not a member. Never NULL: a NULL role would turn every OR below into
  -- NULL, which a caller reading "not true" might still treat as "not false".
  v_role := coalesce(v_role, '');

  v_owner := v_role = 'owner'
          or (c.visibility = 'public' and coalesce(public.comm_workspace_governs(v_me), false));

  return case p_action
    when 'edit_info'          then v_owner or v_role = 'admin'
    when 'rename'             then v_owner
    -- 0935: any member of a non-public channel (0836: owner only).
    when 'add_members'        then (v_owner or (v_role <> '' and c.visibility <> 'public')) and not c.is_archived
    -- 0935: what add_members meant before, for the department bulk add.
    when 'add_department'     then v_owner and not c.is_archived
    when 'remove_members'     then v_owner or v_role = 'admin'
    when 'remove_privileged'  then v_owner
    when 'set_roles'          then v_owner
    when 'transfer'           then v_owner
    when 'archive'            then v_owner
    when 'join'               then v_role = '' and c.visibility = 'public' and not c.is_archived
    when 'leave'              then v_role <> ''
    when 'preferences'        then v_role <> ''
    else false
  end;
end $$;
revoke all on function public.comm_channel_can(uuid, text) from public, anon, authenticated;

-- 2. Add a department's members stays the owner's. Body is 0836's.
create or replace function public.comm_sync_department_members(p_conv uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_me   uuid := public.comm_actor();
  v_dept uuid;
  n      integer;
begin
  if not public.comm_channel_can(p_conv, 'add_department') then
    raise exception 'Only the channel owner can add a whole department.' using errcode = '42501';
  end if;
  select c.department_id into v_dept
    from public.comm_conversations c where c.id = p_conv and c.kind = 'channel';
  if v_dept is null then
    raise exception 'This channel is not linked to a department.' using errcode = '22023';
  end if;

  insert into public.comm_members (conversation_id, user_id, role, added_by)
  select p_conv, l.profile_id, 'member', v_me
    from public.employee_login_ids(array(
           select s.id from public.staff s
            where s.department_id = v_dept
              and coalesce(s.is_active, true)
              and not coalesce(s.blocked, false))) l
  on conflict (conversation_id, user_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.comm_sync_department_members(uuid) from public, anon;
grant execute on function public.comm_sync_department_members(uuid) to authenticated;

-- Verify from the catalog (AGENTS.md "Function grants").
do $$
begin
  if has_function_privilege('anon', 'public.comm_channel_can(uuid, text)', 'EXECUTE') then
    raise exception '0935: comm_channel_can is executable by anon';
  end if;
  if has_function_privilege('anon', 'public.comm_sync_department_members(uuid)', 'EXECUTE') then
    raise exception '0935: comm_sync_department_members is executable by anon';
  end if;
end $$;
