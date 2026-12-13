-- Same membership, two-way blocks, hidden authors and preview rules as
-- chat_my_threads (20261210030000). Restrict mine BEFORE computing summaries.
-- A NULL or inaccessible id returns no rows. No change to list callers.
create function public.chat_thread_details(thread uuid)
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
revoke all on function public.chat_thread_details(uuid) from public, anon;
grant execute on function public.chat_thread_details(uuid) to authenticated;
