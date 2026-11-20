-- 0873 — In a CHANNEL, only the sender may Delete for everyone
-- (user 2026-11-20, artifact "Pulse Channel Delete": "channel la yaru antha msg
-- send pannangalo avanga mattum than delete for everyone kudukka mudiyanum").
--
-- Before: the sender, the conversation's admin (comm_can_manage) and anyone
-- holding communication:delete could delete any channel message for everyone.
-- Now, in a channel, only the author. Group chats and one-to-one chats keep
-- 0737's rule (the sender, and a group's admin). Delete for me (0807,
-- comm_hide_message) is untouched and stays open to every reader.
--
-- The body below is 0737's, unchanged except for the permission test. The
-- screen mirrors it in conversation-view.tsx `mayDelete`.

create or replace function public.comm_delete_message(p_message uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me    uuid := public.comm_actor();
  v_msg   public.comm_messages%rowtype;
  v_kind  text;
  v_paths text[];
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

  select coalesce(array_agg(a.storage_path), '{}') into v_paths
    from public.comm_attachments a where a.message_id = p_message;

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

  return jsonb_build_object('paths', to_jsonb(v_paths));
end $$;
revoke all on function public.comm_delete_message(uuid) from public, anon;
grant execute on function public.comm_delete_message(uuid) to authenticated;
