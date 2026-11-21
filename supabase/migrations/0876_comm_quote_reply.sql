-- ============================================================================
-- 0876 — Pulse: swipe to reply, WhatsApp's quoted reply inside the chat
-- (user 2026-11-21, artifact "Swipe to reply in Pulse", option A: "apply").
--
-- Swiping a message right quotes it above the message box; the reply that is
-- sent shows the quoted message on top, and tapping the quote scrolls to it.
-- Pulse's thread reply (long-press ↩, ⋮) is unchanged — this is a second,
-- lighter kind of reply that stays in the chat.
--
-- WHAT THE DATABASE OWNS HERE IS ONLY THE LINK, the same shape as 0872:
--
--   1. comm_messages.quote_of_id — on the REPLY, the message it quotes. NULL
--      for every existing row and every ordinary message.
--   2. comm_mark_quote(message, quoted) — sets it once, on the CALLER's own
--      live top-level message, quoting a top-level message of the SAME
--      conversation that the caller can read. A label, not a permission: the
--      message itself was already sent by comm_send_message, unchanged.
--
-- A quoted message deleted later keeps the link; the app shows "This message
-- was deleted" in the quote. A quoted row removed outright sets the link NULL.
--
-- A THIRD FK comm_messages → comm_messages (parent_id, thread_reply_id). As
-- 0872 says: no select embeds comm_messages from comm_messages; one written
-- later must name its column, e.g. comm_messages!quote_of_id(...).
--
-- ROLLBACK: drop function public.comm_mark_quote(uuid, uuid);
--           alter table public.comm_messages drop column quote_of_id;
-- The app reads the column through a separate query that tolerates its absence.
-- ============================================================================

alter table public.comm_messages
  add column if not exists quote_of_id uuid references public.comm_messages(id) on delete set null;

create index if not exists comm_messages_quote_of_idx
  on public.comm_messages (quote_of_id) where quote_of_id is not null;

create or replace function public.comm_mark_quote(p_message uuid, p_quoted uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.comm_messages c
     set quote_of_id = q.id
    from public.comm_messages q
   where c.id = p_message
     and q.id = p_quoted
     and c.id <> q.id
     and c.author_id = public.comm_actor()
     and q.conversation_id = c.conversation_id
     and c.parent_id is null
     and q.parent_id is null
     and c.quote_of_id is null
     and c.deleted_at is null
     and q.deleted_at is null
     and q.created_at <= c.created_at
     and public.comm_can_read_at(q.conversation_id, q.created_at);
  if not found then
    raise exception 'That reply could not be linked to the message it quotes.' using errcode = '42501';
  end if;
end $$;

revoke all on function public.comm_mark_quote(uuid, uuid) from public, anon;
grant execute on function public.comm_mark_quote(uuid, uuid) to authenticated;
