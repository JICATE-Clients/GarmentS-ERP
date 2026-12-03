-- ============================================================================
-- Help & Repairs ▸ Settings ▸ Teams: Delete really deletes (user 2026-12-03:
-- "delete panna delete aaganum" — it was switching a used team to Inactive).
--
-- rh_tickets is written only by guarded functions (0739/0740), and its team_id
-- FK refuses the delete of any team that ever held a job. This unlinks those
-- jobs and removes the team in ONE transaction. The jobs stay, with their owner
-- and assignee; they only stop naming a team. Members cascade, and a service
-- category routed to the team falls back to the desk manager (0749 SET NULL).
--
-- Same right and same unit as rh_teams_delete (0739): a definer function reads
-- past RLS, so both are asked here.
-- ============================================================================
create or replace function public.rh_delete_team(p_team_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_loc uuid;
begin
  select location_id into v_loc from public.rh_teams where id = p_team_id for update;
  if v_loc is null
     or not coalesce(public.has_permission('resolve', 'create'), false)
     or not coalesce(public.is_current_location(v_loc), false) then
    raise exception 'That team could not be found, or you cannot delete it' using errcode = 'P0001';
  end if;

  update public.rh_tickets set team_id = null where team_id = p_team_id;
  delete from public.rh_teams where id = p_team_id;
end;
$$;

revoke all on function public.rh_delete_team(uuid) from public, anon;
grant execute on function public.rh_delete_team(uuid) to authenticated;
