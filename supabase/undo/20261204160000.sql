-- Undo 20261204160000: the conversation list goes back to showing only the
-- last message, and reactions lose their time.
drop function if exists public.chat_my_threads();
create function public.chat_my_threads()
returns table (
  id uuid, kind text, name text, event_id uuid, created_at timestamptz,
  last_message_at timestamptz, member_count bigint, other_member_id uuid,
  last_body text, last_author_id uuid, last_at timestamptz, last_removed boolean,
  unread boolean, photo_path text, last_notice text
)
language sql
stable
set search_path = ''
as $$
  select
    t.id, t.kind, t.name, t.event_id, t.created_at, t.last_message_at,
    (select count(*) from public.chat_thread_members c where c.thread_id = t.id) as member_count,
    (
      select o.member_id
      from public.chat_thread_members o
      where o.thread_id = t.id and o.member_id <> auth.uid() and t.kind = 'direct'
      limit 1
    ) as other_member_id,
    newest.body, newest.author_id, newest.created_at,
    newest.removed_at is not null,
    exists (
      select 1
      from public.chat_messages n
      where n.thread_id = t.id
        and n.created_at > mine.last_read_at
        and n.author_id is distinct from auth.uid()
    ),
    t.photo_path,
    newest.notice
  from public.chat_threads t
  join public.chat_thread_members mine
    on mine.thread_id = t.id and mine.member_id = auth.uid()
  left join lateral (
    select g.body, g.author_id, g.created_at, g.removed_at, g.notice
    from public.chat_messages g
    where g.thread_id = t.id
    order by g.created_at desc, g.id desc
    limit 1
  ) newest on true
  where not (t.kind = 'direct' and exists (
    select 1 from public.chat_thread_members o
     where o.thread_id = t.id
       and o.member_id = any ((select public.my_blocked_member_ids())::uuid[])
  ))
  order by t.last_message_at desc;
$$;
revoke all on function public.chat_my_threads() from public, anon;
grant execute on function public.chat_my_threads() to authenticated;

drop index if exists public.chat_message_reactions_thread_when_idx;
drop trigger if exists chat_message_reactions_stamp_when on public.chat_message_reactions;
drop function if exists public.chat_reaction_stamps_when();
alter table public.chat_message_reactions drop column if exists reacted_at;
