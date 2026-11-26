-- 0939 · CHANNELS: EVERY MEMBER CAN ADD PEOPLE, PUBLIC CHANNELS TOO
--
-- User 2026-11-26: "channel la iruka ellam members kkum people or member add pandra
-- button kaatanum channel la irukka ellaralyum add panna mudiyanum", then "apply"
-- on artifact https://claude.ai/artifact/DTCs7nxJSTwxCJBWuCoz8i (option A).
-- Widens 0935, which kept PUBLIC channels join-yourself (user 2026-11-17,
-- artifact "Public Channel Add"); this later instruction reverses that.
--
-- add_members = any active member (or owner / governing workspace admin) of a
-- channel that is not archived. Someone not in the channel still cannot add; they
-- can Join a public one.
--
-- STANDALONE: it repeats 0935 whole, so running 0939 alone is enough even where
-- 0935 was never applied (it is safe to run 0935 first too; 0939 wins).
--
-- NOT WIDENED: "Add <department> members" (owner only), groups (0856), remove,
-- roles, rename, archive. Archived channels still take nobody.
--
-- ROLLBACK: re-run 0935 (public channels back to join-yourself).

-- 1. The ability. Body is 0935's, with add_members widened to public channels.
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
    -- 0939: any member of ANY channel, public included (0935: non-public only).
    when 'add_members'        then (v_owner or v_role <> '') and not c.is_archived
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

-- 2. Add a department's members stays the owner's. Body is 0935's, repeated so
--    this file is whole even where 0935 never ran.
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
    raise exception '0939: comm_channel_can is executable by anon';
  end if;
  if has_function_privilege('anon', 'public.comm_sync_department_members(uuid)', 'EXECUTE') then
    raise exception '0939: comm_sync_department_members is executable by anon';
  end if;
end $$;
