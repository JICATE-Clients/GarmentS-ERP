-- 0875 · A HALF-TYPED MESSAGE STAYS AS A DRAFT
--
-- User 2026-11-21 (artifact "Pulse – Message drafts", option C): a message
-- typed in Pulse and not sent must still be in the box after switching to
-- another app or turning the phone off, as WhatsApp keeps a draft.
--
-- Option C = kept on the device FIRST (lib/comms/drafts.ts, localStorage —
-- works offline and survives the phone going off) and copied here, so the
-- draft also follows the person to their other devices.
--
-- * One row per (person, conversation, thread). parent_id NULL = the chat's
--   own box; a uuid = the reply box of that thread.
-- * body '' is a TOMBSTONE: "cleared / sent at updated_at". It is kept so a
--   second device holding an older copy cannot push the draft back after the
--   message was sent elsewhere. Newest updated_at always wins.
-- * Only the owner ever reads or writes a row, and only through the two
--   functions below; the table's own policy lets a person see their own rows.
-- * A draft for a conversation the person has left is neither saved nor
--   returned.
--
-- location-scope: exempt -- a person's unsent text, not a unit's document.

create table if not exists public.comm_drafts (
  user_id         uuid not null references public.profiles(id) on delete cascade,
  conversation_id uuid not null references public.comm_conversations(id) on delete cascade,
  parent_id       uuid,
  body            text not null default '',
  picked          jsonb not null default '[]'::jsonb,
  updated_at      timestamptz not null default clock_timestamp()
);

create unique index if not exists uq_comm_drafts_scope
  on public.comm_drafts (user_id, conversation_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid));

alter table public.comm_drafts enable row level security;

drop policy if exists comm_drafts_own on public.comm_drafts;
create policy comm_drafts_own on public.comm_drafts
  for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.comm_drafts from anon;

-- Save (or clear, with an empty body) one draft. p_at is when it was typed on
-- the device; an older write never overwrites a newer one.
create or replace function public.comm_save_draft(
  p_conv uuid, p_parent uuid, p_body text, p_picked jsonb, p_at timestamptz
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_me   uuid := public.comm_actor();
  v_body text := coalesce(p_body, '');
  v_at   timestamptz := least(coalesce(p_at, clock_timestamp()), clock_timestamp() + interval '5 minutes');
begin
  if not public.comm_is_member(p_conv) then
    return;
  end if;
  if char_length(v_body) > 40000 then
    raise exception 'A draft can be at most 40,000 characters.' using errcode = '22023';
  end if;
  insert into public.comm_drafts as d (user_id, conversation_id, parent_id, body, picked, updated_at)
  values (v_me, p_conv, p_parent, v_body,
          case when jsonb_typeof(p_picked) = 'array' then p_picked else '[]'::jsonb end, v_at)
  on conflict (user_id, conversation_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do update set body = excluded.body, picked = excluded.picked, updated_at = excluded.updated_at
   where d.updated_at < excluded.updated_at;
end $$;
revoke all on function public.comm_save_draft(uuid, uuid, text, jsonb, timestamptz) from public, anon;
grant execute on function public.comm_save_draft(uuid, uuid, text, jsonb, timestamptz) to authenticated;

-- The caller's drafts (and tombstones from the last 30 days) in conversations
-- they are still in.
create or replace function public.comm_my_drafts()
returns table (conversation_id uuid, parent_id uuid, body text, picked jsonb, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select d.conversation_id, d.parent_id, d.body, d.picked, d.updated_at
    from public.comm_drafts d
   where d.user_id = (select auth.uid())
     and public.comm_is_member(d.conversation_id)
     and (d.body <> '' or d.updated_at > clock_timestamp() - interval '30 days');
$$;
revoke all on function public.comm_my_drafts() from public, anon;
grant execute on function public.comm_my_drafts() to authenticated;
