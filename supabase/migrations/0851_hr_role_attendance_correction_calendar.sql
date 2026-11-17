-- ============================================================================
-- Raagam ERP — 0851 HR gets Attendance Correction and the Calendar
--
-- User 2026-11-17: "give HR role the attendance correction and calendar
-- screens". Both screens are new (0848, and the Calendar rebuilt on
-- 2026-11-16), so nothing granted them yet: HR could neither correct the
-- month's attendance nor mark a holiday.
--
-- Granted the same six actions HR already holds on its other screens
-- (Attendance, Dashboard, Movement Register, Staff).
--
-- TWO HALVES, BECAUSE TODAY THE ROLE IS HELD BY NOBODY. The HR person,
-- YOGESWARI.G, holds her HR screens through her own EMAIL ACCESS, not the
-- HR role (role holders: 0 on 2026-11-17). Granting the role alone would
-- change nothing for her, so her email access gets the same two screens.
-- Matched through her staff record, so no address is written here; if that
-- record has no email, or no email access, the second half adds nothing.
--
-- Only ADDS rows (on conflict do nothing). Removes or changes nothing.
-- ============================================================================

-- 1. The HR role.
insert into public.role_screen_permissions (role_id, module, screen_key, action)
select r.id, 'hr_payroll', sk.key, a.action
from public.roles r
cross join (values ('/hr/attendance-correction'), ('/hr/time-off/calendar')) as sk(key)
cross join (values ('view'), ('create'), ('edit'), ('delete'), ('approve'), ('export')) as a(action)
where r.name = 'HR'
on conflict do nothing;

-- 2. YOGESWARI.G's email access (the HR person, who does not hold the role).
insert into public.user_screen_permissions (user_email, module, screen_key, action)
select ua.user_email, 'hr_payroll', sk.key, a.action
from public.staff st
join public.user_access ua on ua.user_email = lower(btrim(st.email))
cross join (values ('/hr/attendance-correction'), ('/hr/time-off/calendar')) as sk(key)
cross join (values ('view'), ('create'), ('edit'), ('delete'), ('approve'), ('export')) as a(action)
where st.name = 'YOGESWARI.G'
  and exists (select 1 from public.user_screen_permissions x
               where x.user_email = ua.user_email and x.module = 'hr_payroll')
on conflict do nothing;
