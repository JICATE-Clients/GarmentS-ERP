-- 0868 · THE NEXT DC No, SHOWN BEFORE SAVE (user 2026-11-17: "show that DC No, now it's showing as auto").
--
-- A Job Work DC's number is given on insert by `assign_code('DC', 'public.seq_dc')` — 'DC-' and the
-- sequence, 4 digits. The Processing Delivery screen shows the number the next DC will take, the way the
-- Knitting Order shows its next KO No (`next_knitting_order_no`). It PEEKS at the sequence and never
-- consumes it: the number is the next one NOW — a DC saved elsewhere first takes it, and this one the next.

create or replace function public.next_dc_code()
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select 'DC-' || lpad((case when s.is_called then s.last_value + 1 else s.last_value end)::text, 4, '0')
    from public.seq_dc s
$function$;
revoke all on function public.next_dc_code() from public, anon;
grant execute on function public.next_dc_code() to authenticated;
comment on function public.next_dc_code() is 'The DC No the next Job Work DC will take (0868) — a peek, never consumed.';
