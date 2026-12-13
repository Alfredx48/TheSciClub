create or replace function public.chat_my_threads()
returns table(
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
security definer
set search_path = ''
as $$
  with me as materialized (
    select auth.uid() as id,
           public.is_member() as member,
           private.my_hidden_member_ids() as hidden,
           public.my_blocked_member_ids() as blocked
  ),
  mine as materialized (
    select tm.thread_id, tm.last_read_at
      from public.chat_thread_members tm
      join me on me.member and tm.member_id = me.id
  ),
  roster as (
    select tm.thread_id,
           count(*) as member_count,
           min(tm.member_id::text) filter (where tm.member_id <> me.id)::uuid as other_member_id,
           bool_or(tm.member_id = any(me.blocked)) as has_blocked
      from public.chat_thread_members tm
      join mine on mine.thread_id = tm.thread_id
      cross join me
     group by tm.thread_id
  )
  select
    t.id,
    t.kind,
    t.name,
    t.event_id,
    t.created_at,
    t.last_message_at,
    r.member_count,
    case when t.kind = 'direct' then r.other_member_id end as other_member_id,
    newest.body as last_body,
    newest.author_id as last_author_id,
    newest.created_at as last_at,
    newest.removed_at is not null as last_removed,
    exists (
      select 1
        from public.chat_messages n
       where n.thread_id = t.id
         and n.created_at > mine.last_read_at
         and n.author_id is distinct from me.id
         and not coalesce(n.author_id = any(me.hidden), false)
    ) as unread,
    t.photo_path,
    newest.notice as last_notice,
    reacted.emoji as last_reaction,
    reacted.member_id as last_reaction_by,
    reacted.body as last_reaction_to
  from mine
  join public.chat_threads t on t.id = mine.thread_id
  join roster r on r.thread_id = t.id
  cross join me
  left join lateral (
    select g.body, g.author_id, g.created_at, g.removed_at, g.notice
      from public.chat_messages g
     where g.thread_id = t.id
       and not coalesce(g.author_id = any(me.hidden), false)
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
       and not coalesce(x.member_id = any(me.hidden), false)
       and not coalesce(m.author_id = any(me.hidden), false)
     order by x.reacted_at desc
     limit 1
  ) reacted on true
  where not (t.kind = 'direct' and coalesce(r.has_blocked, false))
  order by t.last_message_at desc;
$$;
create or replace function public.chat_thread_details(thread uuid)
returns table(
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
security definer
set search_path = ''
as $$
  with me as materialized (
    select auth.uid() as id,
           public.is_member() as member,
           private.my_hidden_member_ids() as hidden,
           public.my_blocked_member_ids() as blocked
  ),
  mine as materialized (
    select tm.thread_id, tm.last_read_at
      from public.chat_thread_members tm
      join me on me.member and tm.member_id = me.id
     where tm.thread_id = $1
  ),
  roster as (
    select tm.thread_id,
           count(*) as member_count,
           min(tm.member_id::text) filter (where tm.member_id <> me.id)::uuid as other_member_id,
           bool_or(tm.member_id = any(me.blocked)) as has_blocked
      from public.chat_thread_members tm
      join mine on mine.thread_id = tm.thread_id
      cross join me
     group by tm.thread_id
  )
  select
    t.id,
    t.kind,
    t.name,
    t.event_id,
    t.created_at,
    t.last_message_at,
    r.member_count,
    case when t.kind = 'direct' then r.other_member_id end as other_member_id,
    newest.body as last_body,
    newest.author_id as last_author_id,
    newest.created_at as last_at,
    newest.removed_at is not null as last_removed,
    exists (
      select 1
        from public.chat_messages n
       where n.thread_id = t.id
         and n.created_at > mine.last_read_at
         and n.author_id is distinct from me.id
         and not coalesce(n.author_id = any(me.hidden), false)
    ) as unread,
    t.photo_path,
    newest.notice as last_notice,
    reacted.emoji as last_reaction,
    reacted.member_id as last_reaction_by,
    reacted.body as last_reaction_to
  from mine
  join public.chat_threads t on t.id = mine.thread_id
  join roster r on r.thread_id = t.id
  cross join me
  left join lateral (
    select g.body, g.author_id, g.created_at, g.removed_at, g.notice
      from public.chat_messages g
     where g.thread_id = t.id
       and not coalesce(g.author_id = any(me.hidden), false)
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
       and not coalesce(x.member_id = any(me.hidden), false)
       and not coalesce(m.author_id = any(me.hidden), false)
     order by x.reacted_at desc
     limit 1
  ) reacted on true
  where not (t.kind = 'direct' and coalesce(r.has_blocked, false));
$$;
-- Undo 20261212190000: the Chat dot asks every conversation again, as
-- 20261212120000 wrote it, and the upkeep of private.chat_unread_facts goes.
-- Same numbers either way, so this can be run under a live website. The
-- function comes back first, so no read meets a missing table.

create or replace function public.chat_unread_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select m.id, coalesce(m.is_admin, false) as admin
      from public.members m
     where m.id = auth.uid() and m.status = 'active'
  ),
  -- Each list once. Empty lists are '{}', so "<> all" is true for them.
  lists as materialized (
    select
      coalesce((select array_agg(q.thread_id)
                  from public.chat_thread_mutes q
                 where q.member_id = me.id), '{}') as muted,
      -- The direct conversations somebody I blocked is in.
      coalesce((select array_agg(o.thread_id)
                  from public.member_blocks b
                  join public.chat_thread_members o on o.member_id = b.blocked_id
                  join public.chat_threads t on t.id = o.thread_id and t.kind = 'direct'
                 where b.blocker_id = me.id), '{}') as blocked_direct,
      -- Whose messages are hidden from me.
      coalesce((select array_agg(x.member_id) from (
                  select b.blocked_id as member_id
                    from public.member_blocks b
                   where b.blocker_id = me.id
                  union
                  select b.blocker_id
                    from public.member_blocks b
                   where b.blocked_id = me.id and not me.admin
                ) x), '{}') as hidden_authors
      from me
  )
  select count(*)::int
    from me
    cross join lists l
    join public.chat_thread_members mine on mine.member_id = me.id
   where mine.thread_id <> all (l.muted)
     and not exists (
       select from private.chat_viewing v
        where v.thread_id = mine.thread_id and v.member_id = me.id
          and v.until > clock_timestamp()
     )
     and mine.thread_id <> all (l.blocked_direct)
     -- Something new from somebody else: the first such message, read in
     -- (thread_id, created_at) order, is enough.
     and (select true
            from public.chat_messages n
           where n.thread_id = mine.thread_id
             and n.created_at > mine.last_read_at
             and n.author_id is distinct from me.id
             and (n.author_id is null or n.author_id <> all (l.hidden_authors))
           order by n.created_at
           limit 1);
$$;

comment on function public.chat_unread_count() is
  'How many unmuted conversations have unread messages for the signed-in member. See 20261212120000.';

revoke all on function public.chat_unread_count() from public, anon;
grant execute on function public.chat_unread_count() to authenticated;

drop trigger if exists chat_messages_unread_facts on public.chat_messages;
drop trigger if exists chat_thread_members_unread_facts on public.chat_thread_members;
drop trigger if exists chat_thread_members_unread_facts_read on public.chat_thread_members;
drop function if exists private.chat_unread_facts_on_message();
drop function if exists private.chat_unread_facts_on_member();

drop table if exists private.chat_unread_facts;

notify pgrst, 'reload schema';
