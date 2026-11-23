-- ===========================================================================
-- 0855 — user_can_on_screen is the engine's, not a logged-in user's.
--
-- 0854 revoked it from public and anon, but Supabase's default privileges also
-- grant EXECUTE straight to `authenticated` (AGENTS.md "Function grants": a new
-- function is born callable by more than one grant). Verified on the catalog
-- after 0854: has_function_privilege('authenticated', …) = true. That made it a
-- permission oracle — any signed-in user could ask "may person X approve on
-- screen Y". Its only caller is approval_step_approvers, which is SECURITY
-- DEFINER and runs as the owner, so nothing loses access by this.
-- ===========================================================================

revoke all on function public.user_can_on_screen(uuid, text, text, text) from public, anon, authenticated;

do $assert$
begin
  if has_function_privilege('authenticated', 'public.user_can_on_screen(uuid, text, text, text)', 'execute')
     or has_function_privilege('anon', 'public.user_can_on_screen(uuid, text, text, text)', 'execute') then
    raise exception '0855: user_can_on_screen is still callable by a client role';
  end if;
end $assert$;
