-- 0853 · ONE-TIME: PUT BACK WHOEVER WAS LOCKED OUT OF A CHANNEL THEY MADE PRIVATE
--
-- User 2026-11-16 ("private lam show aagala"): channels made private before
-- 0852 vanished from the list of the person who switched them (#edp, #hrd),
-- because a workspace admin who was not a member was outside the channel the
-- moment it became private. 0852 stops it happening again; this brings back
-- the ones already lost.
--
-- Who: every person the audit log records as "made this channel private"
-- (action comm.channel_made_private) on a channel that is STILL private and
-- where they are not an active member. They come back as an OWNER, as 0852
-- now does at the moment of the switch. Nobody else is added; no channel
-- changes visibility. Safe to re-run: an active member is left as they are.

insert into public.comm_members (conversation_id, user_id, role, added_by)
select distinct c.id, a.user_id, 'owner', a.user_id
  from public.audit_log a
  join public.comm_conversations c on c.id::text = a.entity_id::text
 where a.action = 'comm.channel_made_private'
   and c.kind = 'channel' and c.visibility = 'private'
   and a.user_id is not null
on conflict (conversation_id, user_id) do update
   set removed_at = null, removed_by = null, role = 'owner', joined_at = clock_timestamp()
 where public.comm_members.removed_at is not null;
