-- 0850 · A PUBLIC CHANNEL ADDS EVERYONE WHEN IT IS CREATED
--
-- User 2026-11-16: "public channel aa create panna automatic aa ellarum athula
-- add agidanum". A public channel is the whole company's, so creating one now
-- makes every active ERP login a member at once, instead of each person
-- finding it under Browse channels and joining by hand.
--
-- "Everyone" is the same set every other add-people path already uses
-- (comm_active_profiles, 0750): an active profile that is not blocked from the
-- workspace. The creator is the owner; everyone else is a plain member, and
-- can still leave like any other channel.
--
-- A PRIVATE channel is unchanged: only the people picked.
-- Only NEW channels: channels created before this keep their members, and a
-- person who joins the company later is not added to existing channels.
--
-- Body is 0751's, unchanged except for the member insert at the end.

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
  if not public.has_permission('communication', 'create')
     and public.comm_workspace_role(v_me) not in ('owner', 'admin') then
    raise exception 'You do not have permission to create channels.' using errcode = '42501';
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
