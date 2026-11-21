-- 0874 · CREATING A CHANNEL (AND A SECTION) NEEDS A SUPER ADMIN'S SWITCH
--
-- User 2026-11-20 (artifact "Who can create channels", options A + S1):
-- "create channel ellarukkum show aaga kudathu, super admin access kudutha
-- mattum tha avanga channel create panna mudiyanum" — and the same for
-- "Create new section".
--
-- Before: comm_create_channel let in anyone holding communication:create
-- (given through a role, ticked by any Users & Access editor) OR any Messages
-- workspace owner / admin. Now ONE per-person switch decides it:
--
--   * comm_channel_creators — a row = this person may create channels and
--     sections. Super admins may always; they need no row.
--   * Only a super admin can add or remove a row (comm_set_channel_creator,
--     and the table's own policies refuse everyone else).
--   * communication:create and the workspace owner / admin role no longer
--     open channel creation. communication:create still governs what it did
--     elsewhere (starting a group when members may not, communities) — out of
--     this change.
--
-- Sections are kept in the browser (conversation-list.tsx), so their gate is
-- the screen reading comm_may_create_channel through the signed-in user.
-- Channels already created are untouched.
--
-- location-scope: exempt -- a per-person messaging right, not a unit's document.

create table if not exists public.comm_channel_creators (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  granted_by uuid references public.profiles(id) on delete set null default auth.uid(),
  granted_at timestamptz not null default now()
);

alter table public.comm_channel_creators enable row level security;

drop policy if exists comm_channel_creators_read on public.comm_channel_creators;
create policy comm_channel_creators_read on public.comm_channel_creators
  for select to authenticated
  using (user_id = auth.uid() or public.is_super_admin());

drop policy if exists comm_channel_creators_write on public.comm_channel_creators;
create policy comm_channel_creators_write on public.comm_channel_creators
  for all to authenticated
  using (public.is_super_admin())
  with check (public.is_super_admin());

revoke all on public.comm_channel_creators from anon;

-- May this person create channels and sections?
create or replace function public.comm_may_create_channel(uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = '' as $$
  select uid is not null and (
    public.is_super_admin(uid)
    or exists (select 1 from public.comm_channel_creators c where c.user_id = uid)
  );
$$;
revoke all on function public.comm_may_create_channel(uuid) from public, anon;
grant execute on function public.comm_may_create_channel(uuid) to authenticated;

-- The switch. Super admin only; idempotent.
create or replace function public.comm_set_channel_creator(p_user uuid, p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_super_admin() then
    raise exception 'Only a Super Admin can change who may create channels.' using errcode = '42501';
  end if;
  if p_user is null or not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'That person has no login.' using errcode = '22023';
  end if;
  if p_on then
    insert into public.comm_channel_creators (user_id, granted_by)
    values (p_user, auth.uid())
    on conflict (user_id) do nothing;
  else
    delete from public.comm_channel_creators where user_id = p_user;
  end if;
end $$;
revoke all on function public.comm_set_channel_creator(uuid, boolean) from public, anon;
grant execute on function public.comm_set_channel_creator(uuid, boolean) to authenticated;

-- Body is 0850's, unchanged except for the permission test.
create or replace function public.comm_create_channel(
  p_name text, p_visibility text, p_topic text default null,
  p_department_id uuid default null, p_member_ids uuid[] default '{}',
  p_description text default null, p_create_key uuid default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_me     uuid := public.comm_actor();
  v_name   text := public.comm_channel_slug(p_name);
  v_topic  text := nullif(btrim(coalesce(p_topic, '')), '');
  v_desc   text := nullif(btrim(coalesce(p_description, '')), '');
  v_why    text;
  v_others uuid[];
  v_id     uuid;
  v_con    text;
begin
  -- 0874: the per-person switch only a Super Admin can turn on.
  if not public.comm_may_create_channel(v_me) then
    raise exception 'Only people a Super Admin has allowed can create channels.' using errcode = '42501';
  end if;

  -- A replay of a create that already landed returns that channel, unchanged.
  if p_create_key is not null then
    select c.id into v_id from public.comm_conversations c
     where c.created_by = v_me and c.create_key = p_create_key;
    if v_id is not null then return v_id; end if;
  end if;

  v_why := public.comm_channel_name_problem(v_name);
  if v_why is not null then
    raise exception '%', v_why using errcode = '22023';
  end if;
  if coalesce(p_visibility, '') not in ('public', 'private') then
    raise exception 'Choose whether the channel is public or private.' using errcode = '22023';
  end if;
  if v_topic is not null and char_length(v_topic) > 250 then
    raise exception 'Keep the topic to 250 characters.' using errcode = '22023';
  end if;
  if v_desc is not null and char_length(v_desc) > 500 then
    raise exception 'Keep the description to 500 characters.' using errcode = '22023';
  end if;
  -- A switched-off department is not offered (AGENTS.md "Disabled rows", 0749).
  if p_department_id is not null and not exists (
       select 1 from public.departments d where d.id = p_department_id and not coalesce(d.inactive, false)) then
    raise exception 'That department is not available.' using errcode = '22023';
  end if;

  begin
    insert into public.comm_conversations
      (kind, name, topic, description, visibility, department_id, created_by, create_key, workspace_id)
    values
      ('channel', v_name, v_topic, v_desc, p_visibility, p_department_id, v_me, p_create_key, public.comm_workspace_id())
    returning id into v_id;
  exception when unique_violation then
    get stacked diagnostics v_con = constraint_name;
    if v_con = 'uq_comm_conv_create_key' then
      -- Two copies of one create raced; the other one won. Same answer.
      select c.id into v_id from public.comm_conversations c
       where c.created_by = v_me and c.create_key = p_create_key;
      return v_id;
    end if;
    raise exception 'A channel named "%" already exists.', v_name using errcode = '23505';
  end;

  insert into public.comm_members (conversation_id, user_id, role, added_by)
  values (v_id, v_me, 'owner', v_me);

  -- 0850: public → every active login; private → only the people picked.
  if p_visibility = 'public' then
    v_others := public.comm_active_profiles(array(select p.id from public.profiles p), v_me);
  else
    v_others := public.comm_active_profiles(p_member_ids, v_me);
  end if;
  insert into public.comm_members (conversation_id, user_id, role, added_by)
  select v_id, u, 'member', v_me from unnest(v_others) u
  on conflict (conversation_id, user_id) do nothing;

  return v_id;
end $$;
revoke all on function public.comm_create_channel(text, text, text, uuid, uuid[], text, uuid) from public, anon;
grant execute on function public.comm_create_channel(text, text, text, uuid, uuid[], text, uuid) to authenticated;
