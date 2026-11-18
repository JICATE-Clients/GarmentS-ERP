-- 0870 — Pulse ▸ Analytics: each person, and react time (user 2026-11-18,
-- artifact "Pulse Analytics – Response Time": "ovvoru person evlo message
-- pannirukkanga", "react timing um venum", "apply in app").
--
-- 0858's comm_analytics, unchanged except for two additions:
--   * REACT TIME — a person's first emoji reaction on someone else's message,
--     timed from the message in working minutes (comm_work_minutes), exactly as
--     a reply is. kpis.{cur,prev} gain `median_react` and `reactions`.
--   * `people` — one row per person active in the period: messages sent in
--     channels and direct chats, replies with their usual (median) / fastest /
--     slowest time, reactions with their usual time, and the @mentions still
--     waiting on them (the same 4-working-hour list as `waiting`).
-- Groups stay out (0858). Same signature and grants, so it replaces in place.

create or replace function public.comm_analytics(p_days integer default 30, p_department text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_days integer := least(greatest(coalesce(p_days, 30), 1), 180);
  v_dept text := nullif(btrim(coalesce(p_department, '')), '');
  v_to   timestamptz := now();
  v_from timestamptz := now() - make_interval(days => v_days);
  v_prev timestamptz := now() - make_interval(days => 2 * v_days);
  v_out  jsonb;
begin
  perform public.comm_workspace_admin_actor();

  with
  ppl as (
    select r.id, r.full_name, coalesce(r.department, 'No department') as dept, r.status
      from public.comm_workspace_people_rows(null, null, false) r
  ),
  -- Every human message from the previous period on, plus 7 days before it as
  -- context for a reply whose question came earlier. `period` is null for that
  -- context, 'prev' or 'cur' otherwise.
  msg as (
    select m.id, m.conversation_id, m.parent_id, m.author_id, m.created_at, m.reply_count,
           c.kind as ckind, c.name as conv_name, c.visibility,
           coalesce(p.dept, 'No department') as dept,
           case when m.created_at >= v_from then 'cur' when m.created_at >= v_prev then 'prev' end as period
      from public.comm_messages m
      join public.comm_conversations c on c.id = m.conversation_id
      left join ppl p on p.id = m.author_id
     where m.kind = 'message'
       and c.kind <> 'group'   -- 0858: groups are not counted
       and m.author_id is not null
       and m.deleted_at is null
       and m.created_at >= v_prev - interval '7 days'
  ),
  vol_all as (select * from msg where period is not null),
  vol as (select * from vol_all where v_dept is null or dept = v_dept),
  -- The streams: the main timeline, and each thread headed by its parent.
  st as (
    select m.conversation_id::text || ':' || coalesce(m.parent_id::text, 'top') as sk,
           m.id, m.author_id, m.created_at, m.ckind, m.conversation_id, m.dept, m.period
      from msg m
    union all
    select m.conversation_id::text || ':' || m.id::text,
           m.id, m.author_id, m.created_at, m.ckind, m.conversation_id, m.dept, null
      from msg m
     where m.parent_id is null and m.reply_count > 0
  ),
  st1 as (
    select st.*, lag(st.author_id) over (partition by st.sk order by st.created_at, st.id) as prev_author
      from st
  ),
  st2 as (
    select st1.*,
           sum(case when st1.author_id is distinct from st1.prev_author then 1 else 0 end)
             over (partition by st1.sk order by st1.created_at, st1.id) as grp
      from st1
  ),
  st3 as (
    select st2.*,
           min(st2.created_at) over (partition by st2.sk, st2.grp) as run_start,
           row_number() over (partition by st2.sk, st2.grp order by st2.created_at, st2.id) as rn
      from st2
  ),
  st4 as (
    select st3.*, lag(st3.run_start) over (partition by st3.sk order by st3.created_at, st3.id) as prev_start
      from st3
  ),
  -- One row per reply, timed in working minutes.
  rep_all as (
    select s.conversation_id, s.ckind, s.author_id as replier, s.dept, s.period, s.created_at,
           public.comm_work_minutes(s.prev_start, s.created_at) as wm
      from st4 s
     where s.rn = 1
       and s.prev_start is not null
       and s.period is not null
       and s.created_at - s.prev_start <= interval '7 days'
  ),
  rep as (select * from rep_all where v_dept is null or dept = v_dept),
  -- @mentions of someone other than the author, and when (if) they next spoke there.
  men as (
    select mm.user_id, m.id, m.conversation_id, m.created_at, m.ckind, m.conv_name, m.visibility,
           m.author_id, m.period,
           (select min(r.created_at) from public.comm_messages r
             where r.conversation_id = m.conversation_id and r.author_id = mm.user_id
               and r.kind = 'message' and r.created_at > m.created_at) as answered_at
      from vol_all m
      join public.comm_mentions mm on mm.message_id = m.id
      left join ppl pu on pu.id = mm.user_id
     where mm.user_id <> m.author_id
       and (v_dept is null or coalesce(pu.dept, 'No department') = v_dept)
  ),
  waiting as (
    select w.*, public.comm_work_minutes(w.created_at, v_to) as wm
      from men w
     where w.period = 'cur' and w.answered_at is null and w.ckind = 'channel'
  ),
  waiting_long as (select * from waiting where wm >= 240),
  -- 0870: REACT TIME. A person's FIRST reaction on someone else's message
  -- (one row per person per message, whatever the emoji), timed from the
  -- message in working minutes, like a reply. Dated by the reaction.
  rx_all as (
    select x.user_id, coalesce(pu.dept, 'No department') as dept,
           case when x.at >= v_from then 'cur' else 'prev' end as period,
           public.comm_work_minutes(x.msg_at, x.at) as wm
      from (select r.user_id, m.id, m.created_at as msg_at, min(r.created_at) as at
              from public.comm_reactions r
              join msg m on m.id = r.message_id
             where r.user_id <> m.author_id
               and r.created_at >= v_prev
             group by r.user_id, m.id, m.created_at) x
      left join ppl pu on pu.id = x.user_id
     where x.at - x.msg_at <= interval '7 days'
  ),
  rx as (select * from rx_all where v_dept is null or dept = v_dept),
  kp as (
    select per.period,
           (select count(*) from vol v where v.period = per.period) as messages,
           (select count(distinct v.author_id) from vol v where v.period = per.period) as active,
           (select percentile_cont(0.5) within group (order by r.wm) from rep r where r.period = per.period) as median_reply,
           (select round(100.0 * avg((r.wm <= 60)::int), 1) from rep r where r.period = per.period) as within_hour,
           (select round(100.0 * avg((r.wm <= 15)::int), 1) from rep r where r.period = per.period) as within_target,
           (select count(*) from rep r where r.period = per.period) as replies,
           (select round(100.0 * avg((m.answered_at is not null)::int), 1) from men m where m.period = per.period) as mentions_answered,
           (select count(*) from men m where m.period = per.period) as mentions,
           (select percentile_cont(0.5) within group (order by x.wm) from rx x where x.period = per.period) as median_react,
           (select count(*) from rx x where x.period = per.period) as reactions
      from (values ('cur'), ('prev')) per(period)
  ),
  days as (
    select d::date as day
      from generate_series((v_from at time zone 'Asia/Kolkata')::date, (v_to at time zone 'Asia/Kolkata')::date, interval '1 day') d
  ),
  -- One grouped pass each, joined onto every day so a quiet day shows as 0.
  dv as (
    select (v.created_at at time zone 'Asia/Kolkata')::date as day,
           count(*) filter (where v.ckind = 'channel') as channel,
           count(*) filter (where v.ckind = 'direct') as direct,
           count(distinct v.author_id) as active
      from vol v where v.period = 'cur' group by 1
  ),
  dr as (
    select (r.created_at at time zone 'Asia/Kolkata')::date as day,
           percentile_cont(0.5) within group (order by r.wm) as median_reply,
           round(100.0 * avg((r.wm <= 60)::int), 1) as within_hour
      from rep r where r.period = 'cur' group by 1
  ),
  dm as (
    select (m.created_at at time zone 'Asia/Kolkata')::date as day,
           round(100.0 * avg((m.answered_at is not null)::int), 1) as mentions_answered
      from men m where m.period = 'cur' group by 1
  ),
  daily as (
    select dd.day,
           coalesce(dv.channel, 0) as channel, coalesce(dv.direct, 0) as direct,
           coalesce(dv.active, 0) as active, dr.median_reply, dr.within_hour, dm.mentions_answered
      from days dd
      left join dv on dv.day = dd.day
      left join dr on dr.day = dd.day
      left join dm on dm.day = dd.day
  )
  select jsonb_build_object(
    'days', v_days,
    'department', v_dept,
    'from', v_from,
    'to', v_to,
    'target_minutes', 15,
    'departments', coalesce((select jsonb_agg(x.dept order by x.dept) from (select distinct p.dept from ppl p where p.status = 'active') x), '[]'::jsonb),
    'people_total', (select count(*) from ppl p where p.status = 'active' and (v_dept is null or p.dept = v_dept)),
    'kpis', (select jsonb_object_agg(k.period, jsonb_build_object(
               'messages', k.messages, 'active', k.active,
               'median_reply', round(k.median_reply::numeric, 1),
               'within_hour', k.within_hour, 'within_target', k.within_target, 'replies', k.replies,
               'mentions', k.mentions, 'mentions_answered', k.mentions_answered,
               'median_react', round(k.median_react::numeric, 1), 'reactions', k.reactions)) from kp k),
    'waiting_count', (select count(*) from waiting_long),
    'daily', coalesce((select jsonb_agg(jsonb_build_object(
               'day', d.day, 'channel', d.channel, 'direct', d.direct, 'active', d.active,
               'median_reply', round(d.median_reply::numeric, 1), 'within_hour', d.within_hour,
               'mentions_answered', d.mentions_answered) order by d.day) from daily d), '[]'::jsonb),
    'buckets', (select jsonb_build_object(
               'under5',  count(*) filter (where r.wm < 5),
               'to15',    count(*) filter (where r.wm >= 5 and r.wm < 15),
               'to60',    count(*) filter (where r.wm >= 15 and r.wm < 60),
               'to240',   count(*) filter (where r.wm >= 60 and r.wm < 240),
               'over240', count(*) filter (where r.wm >= 240))
               from rep r where r.period = 'cur'),
    'heat', coalesce((select jsonb_agg(jsonb_build_object('dow', h.dow, 'hour', h.hr, 'n', h.n))
               from (select extract(isodow from v.created_at at time zone 'Asia/Kolkata')::int as dow,
                            extract(hour from v.created_at at time zone 'Asia/Kolkata')::int as hr,
                            count(*) as n
                       from vol v where v.period = 'cur'
                      group by 1, 2) h), '[]'::jsonb),
    -- Every department, whatever the filter: the card dims the others instead.
    'by_department', coalesce((select jsonb_agg(jsonb_build_object(
               'name', g.dept, 'replies', g.replies, 'median_reply', round(g.med::numeric, 1),
               'messages', (select count(*) from vol_all v where v.period = 'cur' and v.dept = g.dept)) order by g.med)
               from (select r.dept, count(*) as replies, percentile_cont(0.5) within group (order by r.wm) as med
                       from rep_all r where r.period = 'cur' group by r.dept) g), '[]'::jsonb),
    'top_channels', coalesce((select jsonb_agg(jsonb_build_object(
               'id', t.conversation_id, 'name', t.conv_name, 'messages', t.n, 'people', t.people,
               'median_reply', (select round((percentile_cont(0.5) within group (order by r.wm))::numeric, 1)
                                  from rep r where r.period = 'cur' and r.conversation_id = t.conversation_id)) order by t.n desc)
               from (select v.conversation_id, max(v.conv_name) as conv_name, count(*) as n, count(distinct v.author_id) as people
                       from vol v where v.period = 'cur' and v.ckind = 'channel'
                      group by v.conversation_id order by count(*) desc limit 6) t), '[]'::jsonb),
    'quickest', coalesce((select jsonb_agg(jsonb_build_object(
               'id', q.replier, 'name', p.full_name, 'department', p.dept, 'replies', q.n,
               'median_reply', round(q.med::numeric, 1)) order by q.med, q.n desc)
               from (select r.replier, count(*) as n, percentile_cont(0.5) within group (order by r.wm) as med
                       from rep r where r.period = 'cur' group by r.replier having count(*) >= 5
                      order by 3, 2 desc limit 6) q
               left join ppl p on p.id = q.replier), '[]'::jsonb),
    -- 0870: EACH PERSON — messages sent (channels / direct chats), their usual
    -- reply and react time, and the @mentions still waiting on them. Anyone
    -- who did any of those in the period; most messages first.
    'people', coalesce((select jsonb_agg(jsonb_build_object(
               'id', p.id, 'name', p.full_name, 'department', p.dept,
               'sent_channel', coalesce(s.ch, 0), 'sent_direct', coalesce(s.dm, 0),
               'replies', coalesce(rr.n, 0), 'median_reply', round(rr.med::numeric, 1),
               'fastest_reply', round(rr.mn::numeric, 1), 'slowest_reply', round(rr.mx::numeric, 1),
               'reactions', coalesce(xr.n, 0), 'median_react', round(xr.med::numeric, 1),
               'waiting', coalesce(wt.n, 0))
               order by coalesce(s.ch, 0) + coalesce(s.dm, 0) desc, p.full_name)
               from ppl p
               left join (select v.author_id, count(*) filter (where v.ckind = 'channel') as ch,
                                 count(*) filter (where v.ckind = 'direct') as dm
                            from vol v where v.period = 'cur' group by v.author_id) s on s.author_id = p.id
               left join (select r.replier, count(*) as n, percentile_cont(0.5) within group (order by r.wm) as med,
                                 min(r.wm) as mn, max(r.wm) as mx
                            from rep r where r.period = 'cur' group by r.replier) rr on rr.replier = p.id
               left join (select x.user_id, count(*) as n, percentile_cont(0.5) within group (order by x.wm) as med
                            from rx x where x.period = 'cur' group by x.user_id) xr on xr.user_id = p.id
               left join (select w.user_id, count(*) as n from waiting_long w group by w.user_id) wt on wt.user_id = p.id
              where (v_dept is null or p.dept = v_dept)
                and (s.author_id is not null or rr.replier is not null or xr.user_id is not null or wt.user_id is not null)), '[]'::jsonb),
    'waiting', coalesce((select jsonb_agg(jsonb_build_object(
               'conversation_id', w.conversation_id, 'kind', w.ckind, 'name', w.conv_name,
               'from', pa.full_name, 'to', pt.full_name, 'at', w.created_at, 'work_minutes', round(w.wm),
               'excerpt', case when w.ckind = 'channel' and w.visibility = 'public'
                               then left(regexp_replace(coalesce(mb.body, ''), '<@[0-9a-fA-F-]{36}>', '@…', 'g'), 120) end)
               order by w.created_at)
               from (select * from waiting_long order by created_at limit 8) w
               left join ppl pa on pa.id = w.author_id
               left join ppl pt on pt.id = w.user_id
               left join public.comm_messages mb on mb.id = w.id), '[]'::jsonb)
  ) into v_out;

  return v_out;
end $$;
revoke all on function public.comm_analytics(integer, text) from public, anon;
grant execute on function public.comm_analytics(integer, text) to authenticated;
