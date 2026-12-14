-- A conversation opens in one call with its read mark and the badges, and its
-- messages bring their authors and the members they mention (the owner,
-- 2026-12-13).
--
-- Opening a group used to be, besides the messages: the conversation and its
-- members, then (once the messages had come) the read mark through
-- chat_viewing (20261212110000), then about a second later my_badge_counts,
-- and beside them a read of the messages' authors and one of the members
-- their @names point to. Now:
--
-- * chat_open_thread(thread, mark): the conversation with its members, in the
--   shape the app read before, and, when `mark`, the read mark through the
--   newest message the reader may read (chat_viewing, which also says the
--   conversation is on screen) and the four badge counts after it. One call,
--   beside the messages, in the first round.
-- * mentioned_members(chat_messages): the members a message's @names point
--   to, as chat_authors has them, so the messages read can embed them
--   (`mentioned:mentioned_members(...)`). Authors embed through author_id.

-- ------------------------------------------------------- mentioned_members --
-- The same names the notifications find (private.mentioned_usernames), each
-- as chat_authors gives it to any member. Definer only to reach that private
-- helper: what it returns is what chat_authors already shows the caller.
create or replace function public.mentioned_members(public.chat_messages)
returns setof public.chat_authors
language sql
stable
security definer
set search_path = ''
rows 3
as $$
  select a.*
    from public.chat_authors a
   where a.id in (
     select m.id
       from public.members m
      where m.username = any (private.mentioned_usernames($1.body)::extensions.citext[])
   );
$$;
revoke all on function public.mentioned_members(public.chat_messages) from public, anon;
grant execute on function public.mentioned_members(public.chat_messages) to authenticated;

-- -------------------------------------------------------- chat_open_thread --
-- Invoker: the conversation, its members and the newest message are read
-- under the reader's own policies, as the app's reads were. Null when the
-- reader may not see the conversation, and then nothing is marked.
create or replace function public.chat_open_thread(p_thread uuid, p_mark boolean default true)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  thread jsonb;
  newest record;
  badges jsonb;
begin
  select jsonb_build_object(
           'id', t.id,
           'kind', t.kind,
           'name', t.name,
           'event_id', t.event_id,
           'created_at', t.created_at,
           'last_message_at', t.last_message_at,
           'photo_path', t.photo_path,
           'chat_thread_members', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'member_id', tm.member_id,
                      'last_read_at', tm.last_read_at,
                      'chat_thread_mutes', (
                        select jsonb_build_object('member_id', x.member_id)
                          from public.chat_thread_mutes x
                         where x.thread_id = tm.thread_id and x.member_id = tm.member_id
                      ),
                      'chat_thread_mention_only', (
                        select jsonb_build_object('member_id', x.member_id)
                          from public.chat_thread_mention_only x
                         where x.thread_id = tm.thread_id and x.member_id = tm.member_id
                      )
                    ) order by tm.member_id)
               from public.chat_thread_members tm
              where tm.thread_id = t.id
           ), '[]'::jsonb)
         )
    into thread
    from public.chat_threads t
   where t.id = p_thread;

  if thread is null or not coalesce(p_mark, false) then
    return jsonb_build_object('thread', thread, 'read_through', null, 'badges', null);
  end if;

  select m.id, m.created_at
    into newest
    from public.chat_messages m
   where m.thread_id = p_thread
   order by m.created_at desc, m.id desc
   limit 1;

  -- On screen now, and read through the newest message there is.
  perform public.chat_viewing(p_thread, true, newest.id);

  select jsonb_build_object(
           'chat_unread', b.chat_unread,
           'unseen', b.unseen,
           'unseen_outside_chat', b.unseen_outside_chat,
           'icon_kinds', b.icon_kinds
         )
    into badges
    from public.my_badge_counts() b;

  return jsonb_build_object(
    'thread', thread,
    'read_through', case when newest.id is null then null
                         else jsonb_build_object('id', newest.id, 'created_at', newest.created_at) end,
    'badges', badges
  );
end;
$$;
revoke all on function public.chat_open_thread(uuid, boolean) from public, anon;
grant execute on function public.chat_open_thread(uuid, boolean) to authenticated;
