-- 0871 — An admin's password reset signs the person out everywhere (client 2026-11-19).
--
-- Users & Access ▸ Users ▸ Reset password replaces a person's password. Supabase's
-- admin API changes the password but leaves every existing session alive, so a
-- phone that was signed in before the reset kept working. This deletes the
-- person's sessions (their refresh tokens cascade with them), so no device can
-- renew its sign-in.
--
-- What it cannot do: an access token already issued stays valid until it expires
-- (at most the project's JWT expiry, 1 hour), because the app verifies the JWT
-- locally (`getClaims`). After that the device is sent to the sign-in page.
--
-- Called ONLY by the service role from `adminResetPassword` (lib/users/actions.ts),
-- after its own permission check. Not callable by anon or authenticated — a
-- signed-in user able to call it could sign anyone out.

create or replace function public.admin_revoke_user_sessions(p_user uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  delete from auth.refresh_tokens where user_id = p_user::text;
  delete from auth.sessions where user_id = p_user;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.admin_revoke_user_sessions(uuid) from public, anon, authenticated;
grant execute on function public.admin_revoke_user_sessions(uuid) to service_role;
