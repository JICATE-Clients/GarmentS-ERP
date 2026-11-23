-- ============================================================================
-- 0872 — Pulse: a thread reply "also sent to the chat" knows its thread
-- (user 2026-11-19, the "Pulse Thread Replies" artifact: "apply").
--
-- Since 2026-11-14 a reply ticked "Also send to # channel" is posted twice: the
-- reply in the thread, and an ordinary top-level message with the same text.
-- Nothing tied the two together, so the copy in the channel read as a message
-- out of nowhere. Slack shows "replied to a thread: <first line>" above it and
-- "Also sent to the channel" on the reply; both need this one link.
--
-- WHAT THE DATABASE OWNS HERE IS ONLY THE LINK, exactly as 0812 owns only the
-- Forwarded mark. Both messages are still sent by comm_send_message unchanged.
--
--   1. comm_messages.thread_reply_id — on the COPY, the thread reply it repeats.
--      NULL for every existing row and every ordinary message.
--   2. comm_mark_thread_copy(copy, reply) — sets it once, on the CALLER's own
--      two live messages of ONE conversation: the copy top-level, the reply
--      inside a thread. A label, not a permission.
--
-- A SECOND FK comm_messages → comm_messages (parent_id is the first). AGENTS.md
-- "A second FK breaks every existing embed": no select embeds comm_messages
-- from comm_messages today (checked 2026-11-19); one written later must name
-- its column — comm_messages!parent_id(...) / comm_messages!thread_reply_id(...).
--
-- ROLLBACK: drop function public.comm_mark_thread_copy(uuid, uuid);
--           alter table public.comm_messages drop column thread_reply_id;
-- The app reads the column through separate queries that tolerate its absence.
-- ============================================================================

alter table public.comm_messages
  add column if not exists thread_reply_id uuid references public.comm_messages(id) on delete set null;

create index if not exists comm_messages_thread_reply_idx
  on public.comm_messages (thread_reply_id) where thread_reply_id is not null;

create or replace function public.comm_mark_thread_copy(p_copy uuid, p_reply uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.comm_messages c
     set thread_reply_id = r.id
    from public.comm_messages r
   where c.id = p_copy
     and r.id = p_reply
     and c.author_id = public.comm_actor()
     and r.author_id = c.author_id
     and r.conversation_id = c.conversation_id
     and c.parent_id is null
     and r.parent_id is not null
     and c.thread_reply_id is null
     and c.deleted_at is null
     and r.deleted_at is null;
  if not found then
    raise exception 'That message could not be linked to its thread.' using errcode = '42501';
  end if;
end $$;

revoke all on function public.comm_mark_thread_copy(uuid, uuid) from public, anon;
grant execute on function public.comm_mark_thread_copy(uuid, uuid) to authenticated;
