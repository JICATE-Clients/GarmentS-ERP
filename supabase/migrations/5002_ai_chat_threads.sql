-- ============================================================================
-- 5002 — ASK GARMENTS CHAT HISTORY (GarmentS-only, overnight 2026-12-02)
--
-- One thread per conversation, its messages beneath it. A chat is PRIVATE to the
-- person who had it: every policy is "own rows only" (user_id = auth.uid()), with
-- no admin or super-admin branch — the answers in a thread were computed from what
-- THAT user may see, so showing them to anyone else would leak through RLS.
--
-- user_id defaults to auth.uid() and the insert check pins it there, so a client
-- cannot write a message into someone else's thread by naming their id. A message
-- must also belong to a thread its writer owns (the exists() in the insert check).
--
-- Tool calls are kept as jsonb (name + input + a short result note) so a thread can
-- show WHICH lookups produced an answer; never the full rows the tool returned.
-- ============================================================================

create table if not exists public.ai_chat_threads (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  title      text not null default '' check (char_length(title) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_ai_chat_threads_user on public.ai_chat_threads (user_id, updated_at desc);

drop trigger if exists trg_ai_chat_threads_updated on public.ai_chat_threads;
create trigger trg_ai_chat_threads_updated before update on public.ai_chat_threads
  for each row execute function public.set_updated_at();

create table if not exists public.ai_chat_messages (
  id         uuid primary key default gen_random_uuid(),
  thread_id  uuid not null references public.ai_chat_threads(id) on delete cascade,
  user_id    uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  role       text not null check (role in ('user', 'assistant')),
  content    text not null default '' check (char_length(content) <= 40000),
  tool_calls jsonb not null default '[]'::jsonb,
  model      text,
  created_at timestamptz not null default now()
);
create index if not exists idx_ai_chat_messages_thread on public.ai_chat_messages (thread_id, created_at);

alter table public.ai_chat_threads  enable row level security;
alter table public.ai_chat_messages enable row level security;

-- threads: own rows only
drop policy if exists ai_chat_threads_own_select on public.ai_chat_threads;
create policy ai_chat_threads_own_select on public.ai_chat_threads for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists ai_chat_threads_own_insert on public.ai_chat_threads;
create policy ai_chat_threads_own_insert on public.ai_chat_threads for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists ai_chat_threads_own_update on public.ai_chat_threads;
create policy ai_chat_threads_own_update on public.ai_chat_threads for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists ai_chat_threads_own_delete on public.ai_chat_threads;
create policy ai_chat_threads_own_delete on public.ai_chat_threads for delete to authenticated
  using (user_id = (select auth.uid()));

-- messages: own rows, in an own thread. No UPDATE policy: a message is never edited.
drop policy if exists ai_chat_messages_own_select on public.ai_chat_messages;
create policy ai_chat_messages_own_select on public.ai_chat_messages for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists ai_chat_messages_own_insert on public.ai_chat_messages;
create policy ai_chat_messages_own_insert on public.ai_chat_messages for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.ai_chat_threads t where t.id = thread_id and t.user_id = (select auth.uid()))
  );
drop policy if exists ai_chat_messages_own_delete on public.ai_chat_messages;
create policy ai_chat_messages_own_delete on public.ai_chat_messages for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.ai_chat_threads  from anon;
revoke all on public.ai_chat_messages from anon;
grant select, insert, update, delete on public.ai_chat_threads to authenticated;
grant select, insert, delete on public.ai_chat_messages to authenticated;

notify pgrst, 'reload schema';
