-- ============================================================================
-- A reaction shows in the conversation list
-- ============================================================================
-- A heart on somebody's message changed nothing in Chat: the row went on
-- showing the message, as if nobody had answered it. Now, when a reaction is
-- newer than the last message, the row's last line says so ("You reacted ❤️
-- to "Downloaded…""), as a phone's own Messages does.
--
-- A reaction keeps its row when its emoji changes or is cleared, so the row
-- had no moment of its own (private.reaction_made has one, but members cannot
-- read it). reacted_at is stamped by a trigger whenever the emoji is set or
-- changed, so it cannot be written by hand; rows from before take their
-- private.reaction_made time, and the rest stay null and never show.
--
-- chat_my_threads stays security invoker: the newest reaction is read under
-- the reactions' own rule, so one from a blocked member, or on a removed
-- message, is not seen here either. The list keeps its order and times: a
-- reaction does not move a conversation up or make it unread.
--
-- Deploy before the app that reads the new columns (the old app ignores
-- them). Undo: supabase/undo/20261204160000.sql.
-- Probe: supabase/tests/a-reaction-shows-in-the-list.sql.
-- ============================================================================

alter table public.chat_message_reactions add column if not exists reacted_at timestamptz;

create or replace function public.chat_reaction_stamps_when()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.emoji is null then
    new.reacted_at := null;
  elsif tg_op = 'INSERT' or old.emoji is distinct from new.emoji then
    new.reacted_at := now();
  else
    new.reacted_at := old.reacted_at;
  end if;
  return new;
end;
$$;
revoke all on function public.chat_reaction_stamps_when() from public, anon, authenticated;

drop trigger if exists chat_message_reactions_stamp_when on public.chat_message_reactions;
create trigger chat_message_reactions_stamp_when
  before insert or update on public.chat_message_reactions
  for each row execute function public.chat_reaction_stamps_when();

update public.chat_message_reactions x set reacted_at = r.made_at
  from private.reaction_made r
 where r.target_id = x.target_id and r.member_id = x.member_id
   and x.emoji is not null and x.reacted_at is null and r.made_at > '-infinity';

create index if not exists chat_message_reactions_thread_when_idx
  on public.chat_message_reactions (thread_id, reacted_at desc)
  where emoji is not null and reacted_at is not null;

drop function if exists public.chat_my_threads();
create function public.chat_my_threads()
returns table (
  id uuid,
  kind text,
  name text,
  event_id uuid,
  created_at timestamptz,
  last_message_at timestamptz,
  member_count bigint,
  other_member_id uuid,
  last_body text,
  last_author_id uuid,
  last_at timestamptz,
  last_removed boolean,
  unread boolean,
  photo_path text,
  last_notice text,
  last_reaction text,
  last_reaction_by uuid,
  last_reaction_to text
)
language sql
stable
set search_path = ''
as $$
  select
    t.id,
    t.kind,
    t.name,
    t.event_id,
    t.created_at,
    t.last_message_at,
    (select count(*) from public.chat_thread_members c where c.thread_id = t.id) as member_count,
    (
      select o.member_id
      from public.chat_thread_members o
      where o.thread_id = t.id and o.member_id <> auth.uid() and t.kind = 'direct'
      limit 1
    ) as other_member_id,
    newest.body as last_body,
    newest.author_id as last_author_id,
    newest.created_at as last_at,
    newest.removed_at is not null as last_removed,
    exists (
      select 1
      from public.chat_messages n
      where n.thread_id = t.id
        and n.created_at > mine.last_read_at
        and n.author_id is distinct from auth.uid()
    ) as unread,
    t.photo_path,
    newest.notice as last_notice,
    reacted.emoji as last_reaction,
    reacted.member_id as last_reaction_by,
    reacted.body as last_reaction_to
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
  left join lateral (
    select x.emoji, x.member_id, m.body
    from public.chat_message_reactions x
    join public.chat_messages m on m.id = x.target_id
    where x.thread_id = t.id
      and x.emoji is not null
      and x.reacted_at is not null
      and x.reacted_at > newest.created_at
      and m.removed_at is null
      and m.notice is null
    order by x.reacted_at desc
    limit 1
  ) reacted on true
  where not (t.kind = 'direct' and exists (
    select 1 from public.chat_thread_members o
     where o.thread_id = t.id
       and o.member_id = any ((select public.my_blocked_member_ids())::uuid[])
  ))
  order by t.last_message_at desc;
$$;
revoke all on function public.chat_my_threads() from public, anon;
grant execute on function public.chat_my_threads() to authenticated;
