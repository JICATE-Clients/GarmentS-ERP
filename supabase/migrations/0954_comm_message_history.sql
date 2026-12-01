-- ============================================================================
-- Raagam ERP — 0954 Pulse: nothing sent is ever lost (edit and delete history)
--
-- User 2026-12-01 (the Pulse "Speed & History Maintenance Plan", §2): Pulse is the
-- working record of garment orders, sample approvals and vendor talks, so "no message
-- or attachment is ever deleted" — an edit or a delete changes what people SEE, never
-- what is KEPT.
--
-- ## WHAT HAPPENED BEFORE THIS
--
--   Edit             `comm_edit_message` (0737) overwrote `body`. The old text was gone.
--   Delete for       `comm_delete_message` (0873) set `body = null`, deleted the
--   everyone         attachment rows, and handed their keys to the app, which then
--                    removed the FILES from storage (lib/comms/actions.ts deleteMessage).
--                    Text and files were gone.
--   Daily sweep      `comm_orphan_files` (0761) deletes any comm-files object older than
--                    24 h with no attachment row — so merely keeping the bytes would not
--                    have been enough: the next morning's housekeeping would remove them.
--
-- ## WHAT THIS DOES
--
--   1. `comm_message_history` — one row per edit or delete: the text as it was BEFORE,
--      who did it, when. Filled by a TRIGGER on `comm_messages` for edits, so every path
--      that changes a body (today's RPC, any future one) is covered without asking it.
--   2. `comm_attachment_archive` — the attachment rows a delete takes off the message,
--      kept whole (name, type, size, key). Keyed by `storage_path`.
--   3. `comm_delete_message` — the SAME function as 0873, line for line, plus: it writes
--      the history row (text + files) before clearing, and returns NO paths, so the app's
--      existing "remove these files" step has nothing to remove. No app change is needed
--      and none was made: before this migration the app behaves exactly as today.
--   4. `comm_orphan_files` — the 0761 sweep, now also skipping any archived key.
--
-- ## WHO CAN READ IT
--
-- Nobody through the app, today. RLS is on with NO policies and the API roles hold no
-- grants, so the history is reachable only with the service role (SQL editor, a future
-- admin screen built on a SECURITY DEFINER reader). Deleted files stay unreachable to
-- members too: storage serves a comm-files object only when an ATTACHMENT row says the
-- reader may see its message (`comm_can_read_file`), and an archived file has none.
--
-- ## COST
--
-- Text: ~300–500 bytes per history row. Files: what a delete used to free now stays —
-- photos are already shrunk to ≤1600 px WebP on upload (925b48d4), so ~200 KB each.
-- ============================================================================

-- 1. History of edits and deletes -------------------------------------------
create table if not exists public.comm_message_history (
  id              bigint generated always as identity primary key,
  -- No foreign keys on purpose: the history must outlive the row it describes, even if a
  -- whole conversation is removed by an administrator later.
  message_id      uuid not null,
  conversation_id uuid not null,
  event           text not null check (event in ('edited', 'deleted')),
  -- The text BEFORE this event (null when the message had no text, e.g. files only).
  body            text,
  actor_id        uuid,
  at              timestamptz not null default clock_timestamp()
);
create index if not exists idx_comm_message_history_message on public.comm_message_history (message_id, at);
create index if not exists idx_comm_message_history_conversation on public.comm_message_history (conversation_id, at);
alter table public.comm_message_history enable row level security;
revoke all on table public.comm_message_history from public, anon, authenticated;
comment on table public.comm_message_history is
  'location-scope: exempt -- Pulse message history (0954): text before every edit and delete. Service role only.';

-- 2. Files a delete took off a message --------------------------------------
create table if not exists public.comm_attachment_archive (
  storage_path    text primary key,
  attachment_id   uuid not null,
  message_id      uuid not null,
  conversation_id uuid not null,
  file_name       text not null,
  mime_type       text not null,
  size_bytes      bigint not null,
  uploaded_by     uuid,
  created_at      timestamptz not null,
  archived_by     uuid,
  archived_at     timestamptz not null default clock_timestamp()
);
create index if not exists idx_comm_attachment_archive_message on public.comm_attachment_archive (message_id);
alter table public.comm_attachment_archive enable row level security;
revoke all on table public.comm_attachment_archive from public, anon, authenticated;
comment on table public.comm_attachment_archive is
  'location-scope: exempt -- Pulse files kept after Delete for everyone (0954). Service role only.';

-- 3. Edits: the trigger -----------------------------------------------------
-- Fires only when the TEXT changes on a message that is not being deleted (a delete is
-- recorded by comm_delete_message below, with its files, as one row).
create or replace function public.comm_message_history_on_edit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.body is distinct from old.body
     and old.deleted_at is null
     and new.deleted_at is null then
    insert into public.comm_message_history (message_id, conversation_id, event, body, actor_id)
    values (old.id, old.conversation_id, 'edited', old.body, auth.uid());
  end if;
  return new;
end $$;
revoke all on function public.comm_message_history_on_edit() from public, anon, authenticated;

drop trigger if exists trg_comm_message_history_on_edit on public.comm_messages;
create trigger trg_comm_message_history_on_edit
  before update of body on public.comm_messages
  for each row execute function public.comm_message_history_on_edit();

-- 4. Delete for everyone: 0873's body, keeping what it clears -----------------
create or replace function public.comm_delete_message(p_message uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me    uuid := public.comm_actor();
  v_msg   public.comm_messages%rowtype;
  v_kind  text;
begin
  select * into v_msg from public.comm_messages g where g.id = p_message for update;
  if not found or not public.comm_can_read_at(v_msg.conversation_id, v_msg.created_at) then
    raise exception 'That message could not be found.' using errcode = '42501';
  end if;
  if v_msg.deleted_at is not null then
    return jsonb_build_object('paths', '[]'::jsonb);
  end if;

  select c.kind into v_kind from public.comm_conversations c where c.id = v_msg.conversation_id;
  if v_kind = 'channel' then
    if v_msg.author_id is distinct from v_me then
      raise exception 'In a channel, only the person who sent a message can delete it for everyone.' using errcode = '42501';
    end if;
  elsif not (
       v_msg.author_id = v_me
       or public.comm_can_manage(v_msg.conversation_id)
     ) then
    raise exception 'You can only delete your own messages.' using errcode = '42501';
  end if;

  -- 0954: KEEP before clearing — the text in the history, the files in the archive.
  insert into public.comm_message_history (message_id, conversation_id, event, body, actor_id)
  values (v_msg.id, v_msg.conversation_id, 'deleted', v_msg.body, v_me);
  insert into public.comm_attachment_archive
    (storage_path, attachment_id, message_id, conversation_id, file_name, mime_type, size_bytes, uploaded_by, created_at, archived_by)
  select a.storage_path, a.id, a.message_id, a.conversation_id, a.file_name, a.mime_type, a.size_bytes, a.uploaded_by, a.created_at, v_me
    from public.comm_attachments a
   where a.message_id = p_message
  on conflict (storage_path) do nothing;

  delete from public.comm_attachments where message_id = p_message;
  delete from public.comm_mentions    where message_id = p_message;
  delete from public.comm_reactions   where message_id = p_message;
  delete from public.comm_pins        where message_id = p_message;

  update public.comm_messages
     set body = null, deleted_at = clock_timestamp(), deleted_by = v_me
   where id = p_message;

  if v_msg.parent_id is not null then
    update public.comm_messages
       set reply_count = greatest(reply_count - 1, 0)
     where id = v_msg.parent_id;
  end if;

  -- 0954: NO paths. The app removes whatever keys come back (deleteMessage); the files
  -- are now kept, so it is handed none. Same shape as before, so no app change.
  return jsonb_build_object('paths', '[]'::jsonb);
end $$;
revoke all on function public.comm_delete_message(uuid) from public, anon;
grant execute on function public.comm_delete_message(uuid) to authenticated;

-- 5. The daily sweep leaves archived files alone ------------------------------
create or replace function public.comm_orphan_files(p_hours integer default 24, p_limit integer default 500)
returns setof text language sql stable security definer set search_path = '' as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'comm-files'
     and o.created_at < clock_timestamp() - make_interval(hours => greatest(coalesce(p_hours, 24), 1))
     and not exists (select 1 from public.comm_attachments a where a.storage_path = o.name)
     and not exists (select 1 from public.comm_attachment_archive k where k.storage_path = o.name)
   order by o.created_at
   limit least(greatest(coalesce(p_limit, 500), 1), 1000);
$$;
revoke all on function public.comm_orphan_files(integer, integer) from public, anon, authenticated;

-- 6. Self-check: no API role reaches the history, and the sweep stays service-only --
do $$
begin
  if has_table_privilege('authenticated', 'public.comm_message_history', 'SELECT')
     or has_table_privilege('anon', 'public.comm_message_history', 'SELECT')
     or has_table_privilege('authenticated', 'public.comm_attachment_archive', 'SELECT')
     or has_table_privilege('anon', 'public.comm_attachment_archive', 'SELECT') then
    raise exception '0954: an API role can read the Pulse history tables';
  end if;
  if has_function_privilege('anon', 'public.comm_delete_message(uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.comm_orphan_files(integer,integer)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.comm_message_history_on_edit()', 'EXECUTE') then
    raise exception '0954: a Pulse function is executable by a role that must not run it';
  end if;
end $$;
