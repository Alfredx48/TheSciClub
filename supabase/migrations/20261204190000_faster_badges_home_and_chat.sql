-- ============================================================================
-- Faster badges, Home feed, and Chat reads
-- ============================================================================
-- Measured on live (2026-12-03):
--   - my_badge_counts averaged 217 ms (4 separate passes: chat_unread_count +
--     my_unseen_within(false) + my_unseen_within(true) + notification_badge).
--   - home_feed averaged 549 ms (per-row chat_topic_rank x300, per-row
--     chat_post_score, correlated chat_authors without initplan wrappers).
--   - Home then issued 4 more requests for opening-post metadata (reactions,
--     likes, scores, views).
--   - chat_post_scores called private.chat_post_score(p.id) per row.
--   - chat_mark_posts_seen(uuid[], text) ran its join twice.
--   - chat_my_threads ran SECURITY INVOKER RLS across 6 nested references.
--
-- Everything here keeps exact row-for-row visibility for active members,
-- paused members (read nothing), both sides of a block (including shared
-- groups), administrators, and signed-out visitors.
--
-- Probe: supabase/tests/perf-a-sql-equivalence.sql
-- Undo:  supabase/undo/20261204190000.sql
-- ============================================================================

-- ------------------------------------------------------ 1. chat_authors view
-- Wrap is_member() and auth.uid() in subqueries (initplan) so Postgres runs
-- them once per query instead of once per row.
create or replace view public.chat_authors as
  select id,
         display_name,
         photo_path,
         photo_alt,
         avatar_color,
         level_range,
         exact_level,
         is_admin,
         show_in_browse
           and status = 'active'::text
           and not exists (
             select 1 from public.member_blocks b
              where (b.blocker_id = (select auth.uid()) and b.blocked_id = m.id)
                 or (b.blocker_id = m.id and b.blocked_id = (select auth.uid()))
           ) as has_profile,
         username::text as username,
         injury_type,
         condition_name,
         public.injury_stage(injury_date) as injury_stage,
         public.injury_band(injury_date) as injury_band
    from public.members m
   where (select public.is_member());

-- -------------------------------------------------- 2. single-pass badges
-- One SECURITY DEFINER pass for chat_unread, unseen, unseen_outside_chat,
-- and icon_kinds. Preserves exact rules of chat_unread_count(),
-- private.my_unseen_counts(), and public.notification_badge(auth.uid()).
create or replace function private.my_badge_counts_pass(
  p_rows integer,
  out chat_unread integer,
  out unseen integer,
  out unseen_outside_chat integer,
  out icon_kinds integer,
  out candidates integer,
  out shown_all integer,
  out shown_outside integer,
  out oldest timestamptz,
  out oldest_outside timestamptz
)
returns record
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select auth.uid() as id,
           public.is_member() as member,
           public.is_admin() as admin,
           private.my_hidden_member_ids() as hidden,
           public.my_blocked_member_ids() as blocked
  ),
  my_threads as materialized (
    select tm.thread_id, tm.last_read_at
      from public.chat_thread_members tm
      join me on me.member and tm.member_id = me.id
  ),
  unread_threads as materialized (
    select count(*)::integer as cnt
      from my_threads mine
      join public.chat_threads t on t.id = mine.thread_id
      cross join me
     where exists (
             select 1 from public.chat_messages n
              where n.thread_id = mine.thread_id
                and n.created_at > mine.last_read_at
                and n.author_id is distinct from me.id
                and not coalesce(n.author_id = any(me.hidden), false)
           )
       and not (t.kind = 'direct' and exists (
             select 1 from public.chat_thread_members o
              where o.thread_id = t.id
                and o.member_id = any(me.blocked)
           ))
       and not exists (
             select 1 from public.chat_thread_mutes q
              where q.thread_id = mine.thread_id and q.member_id = me.id
           )
  ),
  has_unseen as materialized (
    select exists (
      select 1 from public.notifications n
        join me on me.member and n.member_id = me.id
       where n.seen_at is null
         and n.created_at > now() - interval '30 days'
    ) as any_unseen
  ),
  newest as materialized (
    select n.id, n.created_at,
           (n.kind in ('direct', 'group', 'group_add')
            or (n.kind = 'reaction' and n.thread_id is not null)) as is_chat
      from public.notifications n
      join me on me.member and n.member_id = me.id
      join has_unseen hu on hu.any_unseen
     where n.created_at > now() - interval '30 days'
     order by n.created_at desc, n.id
     limit p_rows
  ),
  recent as materialized (
    select n.id, n.created_at, n.seen_at, n.kind, n.thread_id, n.organization_id, n.detail,
           n.actor_id, w.is_chat,
           m.removed_at as message_removed, tp.room_id, tp.author_id as topic_author,
           rm.opened_at as room_opened_at,
           p.removed_at as post_removed, ix.id as ix_id, ix.introduced_by, ox.id as other_id,
           ox.status as other_status
      from newest w
      join public.notifications n on n.id = w.id
      left join public.chat_messages m on m.id = n.message_id
      left join public.chat_topics tp on tp.id = n.topic_id
      left join public.chat_rooms rm on rm.id = tp.room_id
      left join public.chat_posts p on p.id = n.post_id
      left join public.introductions ix on ix.id = n.introduction_id
      left join lateral (
        select o.id, o.status from public.members o
         where o.id = case when ix.first_id = n.member_id then ix.second_id else ix.first_id end
         offset 0
      ) ox on ix.id is not null
  ),
  orgs as materialized (
    select o.organization_id, public.speaks_for(o.organization_id) as speaks
      from (select distinct organization_id from recent
             where kind in ('invite_request', 'join_request') and organization_id is not null) o
  ),
  muted_kinds as materialized (
    select x.kind from public.push_muted_kinds x
      join me on me.member and x.member_id = me.id
  ),
  evaluated as materialized (
    select n.id, n.created_at, n.seen_at, n.kind, n.is_chat,
           -- Bell visibility (matches private.my_unseen_within)
           (
             case
               when n.kind in ('direct', 'group', 'group_add') then exists (
                 select 1 from my_threads x where x.thread_id = n.thread_id
               )
               when n.kind in ('reply', 'reply_participant') then
                 n.room_id is not null and (n.room_opened_at is not null or me.admin)
               when n.kind = 'like' then
                 n.post_removed is null and n.room_id is not null and (n.room_opened_at is not null or me.admin)
               when n.kind = 'reaction' and n.thread_id is not null then
                 n.message_removed is null and exists (
                   select 1 from my_threads x where x.thread_id = n.thread_id
                 )
               when n.kind in ('reaction', 'mention') then
                 n.post_removed is null and n.room_id is not null and (n.room_opened_at is not null or me.admin)
               when n.kind in ('report', 'blocks_weekly') then me.admin
               when n.kind = 'invite_request' then coalesce(o.speaks, false)
               when n.kind = 'join_request' then coalesce(o.speaks, false) or me.admin
               when n.kind = 'introduction' and n.detail = 'opened' then
                 n.introduced_by = me.id or exists (
                   select 1 from my_threads x where x.thread_id = n.thread_id
                 )
               when n.kind = 'introduction' then n.ix_id is not null and n.other_status = 'active'
               else true
             end
             and not coalesce(n.actor_id = any(me.hidden), false)
             and not coalesce(n.topic_author = any(me.hidden), false)
             and not coalesce(n.other_id = any(me.hidden), false)
           ) as in_bell,
           -- App icon kind visibility (matches public.notification_badge)
           (
             n.seen_at is null
             and not exists (
               select 1 from muted_kinds mk
                where mk.kind = case n.kind when 'blocks_weekly' then 'report' else n.kind end
             )
             and case
               when n.kind in ('direct', 'group', 'group_add') then exists (
                 select 1 from my_threads x where x.thread_id = n.thread_id
               )
               when n.kind = 'reaction' and n.thread_id is not null then
                 n.message_removed is null and exists (
                   select 1 from my_threads x where x.thread_id = n.thread_id
                 )
               when n.kind in ('reply', 'reply_participant') then
                 n.room_opened_at is not null or me.admin
               when n.kind in ('like', 'reaction', 'mention') then
                 n.post_removed is null and (n.room_opened_at is not null or me.admin)
               when n.kind in ('report', 'blocks_weekly') then me.admin
               else true
             end
             and not coalesce(n.actor_id = any(me.hidden), false)
             and not coalesce(n.topic_author = any(me.hidden), false)
           ) as in_icon,
           case
             when n.kind in ('direct', 'group', 'group_add') then 'messages'
             when n.kind in ('reply', 'reply_participant') then 'replies'
             when n.kind in ('event_reminder', 'event_starting', 'check_in_reminder',
                             'event_followup', 'org_events', 'event_notice', 'event_changed') then 'events'
             when n.kind in ('report', 'blocks_weekly') then 'reports'
             else n.kind
           end as kind_group
      from recent n
      cross join me
      left join orgs o on o.organization_id = n.organization_id
  )
  select
    (select cnt from unread_threads),
    (select count(*)::integer from (
      select e.seen_at from evaluated e where e.in_bell
       order by e.created_at desc, e.id limit 100
    ) top where top.seen_at is null),
    (select count(*)::integer from (
      select e.seen_at from evaluated e where e.in_bell and not e.is_chat
       order by e.created_at desc, e.id limit 100
    ) top where top.seen_at is null),
    (select count(distinct e.kind_group)::integer from evaluated e where e.in_icon),
    (select count(*)::integer from newest),
    (select count(*)::integer from evaluated e where e.in_bell),
    (select count(*)::integer from evaluated e where e.in_bell and not e.is_chat),
    (select min(w.created_at) from newest w),
    (select min(w.created_at) from newest w where not w.is_chat);
$$;

revoke all on function private.my_badge_counts_pass(integer) from public, anon, authenticated;

create or replace function public.my_badge_counts()
returns table(chat_unread integer, unseen integer, unseen_outside_chat integer, icon_kinds integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me constant uuid := auth.uid();
  newest_rows constant integer := 300;
  pass record;
  outside_pass record;
begin
  if me is null or not public.is_member() then
    return query select 0, 0, 0, 0;
    return;
  end if;

  select * into pass from private.my_badge_counts_pass(newest_rows);

  -- Only if the 300-row window was full and older unseen rows sit behind it,
  -- fall back to the full 30-day window so counts stay exact in every edge case.
  if pass.candidates = newest_rows and exists (
    select 1 from public.notifications n
     where n.member_id = me and n.seen_at is null
       and n.created_at > now() - interval '30 days'
       and n.created_at <= pass.oldest
  ) then
    if pass.shown_all < 100 or pass.shown_outside < 100 then
      select * into pass from private.my_badge_counts_pass(null);
    else
      pass.icon_kinds := coalesce(public.notification_badge(me), 0);
    end if;
  elsif pass.candidates = newest_rows and pass.shown_outside < 100 and exists (
    select 1 from public.notifications n
     where n.member_id = me and n.seen_at is null
       and n.created_at > now() - interval '30 days'
       and n.created_at <= coalesce(pass.oldest_outside, pass.oldest)
       and not (n.kind in ('direct', 'group', 'group_add')
                or (n.kind = 'reaction' and n.thread_id is not null))
  ) then
    select * into outside_pass from private.my_unseen_within(true, null);
    pass.unseen_outside_chat := outside_pass.unseen;
  end if;

  return query select pass.chat_unread, pass.unseen, pass.unseen_outside_chat, pass.icon_kinds;
end;
$$;

comment on function public.my_badge_counts() is
  'The Chat dot, bell, Me dot and app icon count in one SECURITY DEFINER pass. See 20261204190000.';

revoke all on function public.my_badge_counts() from public, anon;
grant execute on function public.my_badge_counts() to authenticated;

-- ---------------------------------------------------- 3. set-based post scores
create or replace function public.chat_post_scores(post_ids uuid[])
returns table(post_id uuid, score integer, my_vote smallint, boost integer)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select auth.uid() as id,
           public.is_admin() as admin,
           public.my_readable_room_ids() as rooms
  ),
  posts as materialized (
    select p.id
      from public.chat_posts p
      join public.chat_topics t on t.id = p.topic_id
      cross join me
     where p.id = any(post_ids[1:1000])
       and t.room_id = any(me.rooms)
  ),
  likes as (
    select l.post_id,
           count(*)::integer as cnt,
           bool_or(l.member_id = (select id from me)) as mine
      from public.chat_post_likes l
      join posts p on p.id = l.post_id
     group by l.post_id
  ),
  downs as (
    select d.post_id,
           count(*)::integer as cnt,
           bool_or(d.member_id = (select id from me)) as mine
      from public.chat_post_downvotes d
      join posts p on p.id = d.post_id
     group by d.post_id
  ),
  boosts as (
    select distinct b.post_id
      from public.chat_post_boosts b
      join posts p on p.id = b.post_id
     where (select admin from me)
       and b.boosted_at > now() - interval '14 days'
  )
  select p.id as post_id,
         (coalesce(l.cnt, 0) - coalesce(d.cnt, 0))::integer as score,
         case
           when coalesce(l.mine, false) then 1
           when coalesce(d.mine, false) then -1
           else 0
         end::smallint as my_vote,
         case
           when (select admin from me) then case when b.post_id is not null then 10 else 0 end
         end as boost
    from posts p
    left join likes l on l.post_id = p.id
    left join downs d on d.post_id = p.id
    left join boosts b on b.post_id = p.id;
$$;

-- ------------------------------------------- 4. single-join mark posts seen
create or replace function public.chat_mark_posts_seen(post_ids uuid[], device text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if device is null or device not in ('mobile', 'desktop') then
    raise exception 'A device is mobile or desktop.' using errcode = '22023';
  end if;
  if not public.is_active_member() then
    return;
  end if;

  with readable as materialized (
    select p.id
      from public.chat_posts p
      join public.chat_topics t on t.id = p.topic_id
     where p.id = any(post_ids[1:200])
       and p.removed_at is null
       and p.author_id is distinct from (select auth.uid())
       and t.room_id = any((select public.my_readable_room_ids())::text[])
  ),
  seen as (
    insert into public.chat_post_views (post_id, member_id)
    select r.id, (select auth.uid()) from readable r
    on conflict do nothing
  )
  insert into public.chat_post_view_devices (post_id, member_id, device)
  select r.id, (select auth.uid()), device from readable r
  on conflict do nothing;
end;
$$;

-- --------------------------------------------------- 5. faster chat_my_threads
-- SECURITY DEFINER with explicit active-member and two-way block checks,
-- avoiding repeated RLS evaluations across nested subqueries. Keeps the
-- 18-column signature from 20261204160000 (including newest reaction).
drop function if exists public.chat_my_threads();
create function public.chat_my_threads()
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

revoke all on function public.chat_my_threads() from public, anon;
grant execute on function public.chat_my_threads() to authenticated;

-- ------------------------------------------- 6. set-based home_topics_ranked
-- Replaces per-row private.chat_topic_rank (up to 300 calls) and per-row
-- private.chat_post_score with set-based aggregations.
create or replace function public.home_topics_ranked(max_rows integer default 40)
returns table(topic_id uuid, rank double precision, previews jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select public.my_readable_room_ids() as rooms,
           private.my_hidden_member_ids() as hidden,
           private.my_hidden_anonymous_topic_ids() as hidden_anon_topics,
           private.my_hidden_anonymous_post_ids() as hidden_anon_posts
  ),
  candidates as materialized (
    select t.id, t.author_id, t.last_post_at
      from public.chat_topics t
      join public.chat_rooms room on room.id = t.room_id
      cross join me
     where room.show_in_home and room.opened_at is not null
       and t.room_id = any(me.rooms)
       and not coalesce(t.author_id = any(me.hidden), false)
       and not (t.anonymous and t.id = any(me.hidden_anon_topics))
     order by t.last_post_at desc, t.id desc
     limit 300
  ),
  openings as materialized (
    select c.id as topic_id, c.author_id, c.last_post_at,
           case when op.removed_at is null then op.id end as opening_id
      from candidates c
      left join lateral (
        select p.id, p.removed_at
          from public.chat_posts p
         where p.topic_id = c.id
         order by p.created_at, p.id
         limit 1
      ) op on true
  ),
  opening_boosts as (
    select b.post_id, max(b.boosted_at) as boosted_at
      from public.chat_post_boosts b
      join openings o on o.opening_id = b.post_id
     group by b.post_id
  ),
  opening_likes as (
    select l.post_id, count(*) as cnt
      from public.chat_post_likes l
      join openings o on o.opening_id = l.post_id
     where l.member_id is distinct from o.author_id
     group by l.post_id
  ),
  opening_downs as (
    select d.post_id, count(*) as cnt
      from public.chat_post_downvotes d
      join openings o on o.opening_id = d.post_id
     group by d.post_id
  ),
  ranked as materialized (
    select o.topic_id as id, o.last_post_at,
           (extract(epoch from greatest(o.last_post_at, ob.boosted_at)) / 3600.0
            + 4 * least(greatest(coalesce(ol.cnt, 0) - coalesce(od.cnt, 0), 0), 12))::double precision as rank
      from openings o
      left join opening_boosts ob on ob.post_id = o.opening_id
      left join opening_likes ol on ol.post_id = o.opening_id
      left join opening_downs od on od.post_id = o.opening_id
     order by rank desc, o.last_post_at desc, o.topic_id desc
     limit least(greatest(coalesce(max_rows, 40), 1), 100)
  ),
  reply_rows as materialized (
    select r.id as topic_id, p.id, p.created_at, p.author_id
      from ranked r
      cross join me
      join public.chat_posts p on p.topic_id = r.id
      cross join lateral (
        select f.id from public.chat_posts f where f.topic_id = r.id
         order by f.created_at, f.id limit 1
      ) opening
     where p.removed_at is null
       and (p.reply_to is null or p.reply_to = opening.id)
       and p.id <> opening.id
       and not coalesce(p.author_id = any(me.hidden), false)
       and not (p.anonymous and p.id = any(me.hidden_anon_posts))
  ),
  reply_likes as (
    select l.post_id, count(*)::integer as cnt
      from public.chat_post_likes l
      join reply_rows r on r.id = l.post_id
     group by l.post_id
  ),
  reply_downs as (
    select d.post_id, count(*)::integer as cnt
      from public.chat_post_downvotes d
      join reply_rows r on r.id = d.post_id
     group by d.post_id
  ),
  scored as materialized (
    select r.topic_id, r.id, r.created_at, r.author_id,
           (coalesce(rl.cnt, 0) - coalesce(rd.cnt, 0))::integer as score,
           false as unread
      from reply_rows r
      left join reply_likes rl on rl.post_id = r.id
      left join reply_downs rd on rd.post_id = r.id
     where coalesce(rl.cnt, 0) - coalesce(rd.cnt, 0) >= 0
  ),
  picks as (
    select r.id as topic_id, r.rank, r.last_post_at,
      (select s.id from scored s where s.topic_id = r.id and s.score >= 1
        order by s.score desc, s.created_at desc, s.id desc limit 1) as top_id,
      (select s.id from scored s where s.topic_id = r.id and s.unread
        order by s.created_at, s.id limit 1) as unread_id,
      (select s.id from scored s where s.topic_id = r.id
        order by s.created_at desc, s.id desc limit 1) as newest_id
    from ranked r
  ),
  picks2 as (
    select p.*,
      coalesce(
        case when p.unread_id is distinct from p.top_id then p.unread_id end,
        (select s.id from scored s where s.topic_id = p.topic_id
           and s.id is distinct from p.top_id
         order by s.created_at desc, s.id desc limit 1)
      ) as second_id
    from picks p
  ),
  picks3 as (
    select p.*,
      case
        when p.top_id is not null then null
        else (select s.id from scored s where s.topic_id = p.topic_id
                and s.id is distinct from p.second_id
              order by s.created_at desc, s.id desc limit 1)
      end as third_id
    from picks2 p
  )
  select p.topic_id, p.rank,
    coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind) order by x.ord)
               filter (where x.id is not null), '[]'::jsonb)
  from picks3 p
  cross join lateral (values
    (1, p.top_id, 'top'),
    (2, p.second_id, case when p.second_id = p.unread_id then 'unread'
                          when p.second_id = p.newest_id then 'latest' else 'reply' end),
    (3, p.third_id, 'reply')
  ) as x(ord, id, kind)
  group by p.topic_id, p.rank, p.last_post_at
  order by p.rank desc, p.last_post_at desc, p.topic_id desc;
$$;

-- ---------------------------------------------------------- 7. faster home_feed
-- Joins chat_authors instead of running a correlated subquery per topic and reply.
create or replace function public.home_feed(
  p_show text default 'all'::text,
  p_sort text default 'ranking'::text,
  max_rows integer default 40
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with picked as materialized (
    select r.topic_id, (r.ord - 1)::integer as ord, r.previews
      from public.home_topics_ranked(max_rows)
           with ordinality as r(topic_id, rank, previews, ord)
     where coalesce(p_show, 'all') = 'all' and coalesce(p_sort, 'ranking') = 'ranking'
    union all
    select s.topic_id, s.ord, null::jsonb
      from public.home_topics_shown(p_show, p_sort, max_rows) s
     where not (coalesce(p_show, 'all') = 'all' and coalesce(p_sort, 'ranking') = 'ranking')
  ),
  cards as materialized (
    select k.ord, k.previews, t.id, t.room_id, t.title, t.author_id,
           t.created_at, t.last_post_at, t.reply_count, t.is_question,
           room.name as room_name, room.description as room_description,
           room.category as room_category, room.icon as room_icon,
           room.sort_order as room_sort_order, room.opened_at as room_opened_at,
           room.show_in_home as room_show_in_home, room.created_by as room_created_by,
           opening.id as opening_id, opening.body as opening_body
      from picked k
      join public.chat_topics t on t.id = k.topic_id
      join public.chat_rooms room on room.id = t.room_id
        and room.show_in_home and room.opened_at is not null
      left join lateral (
        select f.id,
          jsonb_build_object(
            'id', f.id, 'topic_id', f.topic_id, 'author_id', f.author_id,
            'body', f.body, 'attachments', f.attachments,
            'created_at', f.created_at, 'removed_at', f.removed_at,
            'removed_by_admin', f.removed_by_admin, 'edited_at', f.edited_at,
            'reply_to', f.reply_to, 'link_preview', f.link_preview,
            'anonymous', f.anonymous, 'by_asker', f.by_asker,
            'organization_author_id', f.organization_author_id) as body
        from public.chat_posts f
        where f.topic_id = t.id
        order by f.created_at, f.id
        limit 1
      ) opening on true
  ),
  reply_posts as materialized (
    select c.id as topic_id, p.id, p.author_id, p.body, p.attachments,
           p.created_at, p.removed_at, p.removed_by_admin, p.edited_at,
           p.reply_to, p.link_preview, p.anonymous, p.by_asker
      from cards c
      join public.chat_posts p on p.topic_id = c.id
     where p.removed_at is null
       and case
         when c.previews is not null then
           p.id in (select (x ->> 'id')::uuid from jsonb_array_elements(c.previews) x)
         else
           p.id = (
             select f.id from public.chat_posts f
              where f.topic_id = c.id and f.removed_at is null
                and f.id is distinct from c.opening_id
                and (f.reply_to is null or f.reply_to = c.opening_id)
              order by f.created_at, f.id limit 1)
       end
  ),
  authors as materialized (
    select a.id, to_jsonb(a) as body
      from public.chat_authors a
     where a.id in (
       select c.author_id from cards c where c.author_id is not null
       union
       select r.author_id from reply_posts r where r.author_id is not null
     )
  ),
  replies_by_topic as (
    select r.topic_id,
           jsonb_agg(
             jsonb_build_object(
               'id', r.id, 'topic_id', r.topic_id, 'author_id', r.author_id,
               'body', r.body, 'attachments', r.attachments,
               'created_at', r.created_at, 'removed_at', r.removed_at,
               'removed_by_admin', r.removed_by_admin, 'edited_at', r.edited_at,
               'reply_to', r.reply_to, 'link_preview', r.link_preview,
               'anonymous', r.anonymous, 'by_asker', r.by_asker,
               'author', a.body)
             order by r.created_at, r.id) as body
      from reply_posts r
      left join authors a on a.id = r.author_id
     group by r.topic_id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'room_id', c.room_id,
      'room', jsonb_build_object(
        'id', c.room_id, 'name', c.room_name, 'description', c.room_description,
        'category', c.room_category, 'icon', c.room_icon, 'sort_order', c.room_sort_order,
        'opened_at', c.room_opened_at, 'show_in_home', c.room_show_in_home,
        'created_by', c.room_created_by),
      'title', c.title,
      'author_id', c.author_id,
      'created_at', c.created_at,
      'last_post_at', c.last_post_at,
      'reply_count', c.reply_count,
      'is_question', c.is_question,
      'ord', c.ord,
      'previews', c.previews,
      'author', a.body,
      'opening', case when c.opening_id is null then '[]'::jsonb
                      else jsonb_build_array(c.opening_body) end,
      'replies', coalesce(rbt.body, '[]'::jsonb)
    ) order by c.ord
  ), '[]'::jsonb)
  from cards c
  left join authors a on a.id = c.author_id
  left join replies_by_topic rbt on rbt.topic_id = c.id;
$$;

-- ------------------------------------------- 8. one call for Home's post data
-- Returns likes, scores, reactions, and view counts for up to 1,000 posts in
-- one round trip, with the same room, active-member, and two-way block rules
-- as chat_post_likes, chat_post_scores, chat_post_reactions, and
-- chat_post_view_counts.
create or replace function public.chat_post_home_meta(post_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select auth.uid() as id,
           public.is_member() as member,
           public.is_admin() as admin,
           public.my_readable_room_ids() as rooms,
           private.my_hidden_member_ids() as hidden
  ),
  posts as materialized (
    select p.id, p.topic_id, p.author_id, p.created_at, p.removed_at
      from public.chat_posts p
      join public.chat_topics t on t.id = p.topic_id
      cross join me
     where me.member
       and p.id = any(post_ids[1:1000])
       and t.room_id = any(me.rooms)
  ),
  likes_all as materialized (
    select l.post_id, l.member_id, l.liked_at
      from public.chat_post_likes l
      join posts p on p.id = l.post_id
  ),
  downs_all as (
    select d.post_id,
           count(*)::integer as cnt,
           bool_or(d.member_id = (select id from me)) as mine
      from public.chat_post_downvotes d
      join posts p on p.id = d.post_id
     group by d.post_id
  ),
  likes_agg as (
    select l.post_id,
           count(*)::integer as cnt,
           bool_or(l.member_id = (select id from me)) as mine
      from likes_all l
     group by l.post_id
  ),
  boosts as (
    select distinct b.post_id
      from public.chat_post_boosts b
      join posts p on p.id = b.post_id
     where (select admin from me)
       and b.boosted_at > now() - interval '14 days'
  ),
  reactions_all as materialized (
    select r.target_id, r.member_id, r.emoji
      from public.chat_post_reactions r
      join posts p on p.id = r.target_id and p.removed_at is null
  ),
  views_all as (
    select p.id as post_id,
           (select count(distinct v.member_id) from (
              select tr.member_id from public.chat_topic_reads tr
               where tr.topic_id = p.topic_id and tr.last_read_at >= p.created_at
              union all
              select s.member_id from public.chat_post_views s where s.post_id = p.id
              union all
              select l.member_id from likes_all l where l.post_id = p.id
              union all
              select x.member_id from reactions_all x where x.target_id = p.id
            ) v
            where v.member_id is distinct from p.author_id) as view_count
      from posts p
     where p.removed_at is null
  )
  select jsonb_build_object(
    'likes', coalesce((
      select jsonb_agg(
               jsonb_build_object('post_id', l.post_id, 'member_id', l.member_id)
               order by l.liked_at, l.post_id, l.member_id)
        from likes_all l
        cross join me
       where not (l.member_id = any(me.hidden))
    ), '[]'::jsonb),
    'scores', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'post_id', p.id,
                 'score', (coalesce(l.cnt, 0) - coalesce(d.cnt, 0))::integer,
                 'my_vote', case
                   when coalesce(l.mine, false) then 1
                   when coalesce(d.mine, false) then -1
                   else 0
                 end,
                 'boost', case
                   when (select admin from me) then case when b.post_id is not null then 10 else 0 end
                   else null
                 end)
               order by p.id)
        from posts p
        left join likes_agg l on l.post_id = p.id
        left join downs_all d on d.post_id = p.id
        left join boosts b on b.post_id = p.id
    ), '[]'::jsonb),
    'reactions', coalesce((
      select jsonb_agg(
               jsonb_build_object('target_id', r.target_id, 'member_id', r.member_id, 'emoji', r.emoji)
               order by r.target_id, r.member_id)
        from reactions_all r
        cross join me
       where not (r.member_id = any(me.hidden))
    ), '[]'::jsonb),
    'views', coalesce((
      select jsonb_agg(
               jsonb_build_object('post_id', v.post_id, 'view_count', v.view_count)
               order by v.post_id)
        from views_all v
    ), '[]'::jsonb)
  );
$$;

comment on function public.chat_post_home_meta(uuid[]) is
  'Likes, scores, reactions, and view counts for Home opening posts in one call. See 20261204190000.';

revoke all on function public.chat_post_home_meta(uuid[]) from public, anon;
grant execute on function public.chat_post_home_meta(uuid[]) to authenticated;

notify pgrst, 'reload schema';
