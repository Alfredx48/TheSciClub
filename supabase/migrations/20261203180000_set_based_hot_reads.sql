-- ============================================================================
-- Set-based hot reads: event_attendees, browse_members, chat_room_stats,
-- home_topics_ranked, chat_post_view_counts, and room topic lists
-- ============================================================================
-- Replaces per-row correlated subqueries and per-row helper calls with
-- set-based CTE aggregations and InitPlan permission checks, with zero change
-- to columns, types, ordering, visibility or blocking rules.
--
-- Also widens two existing B-tree indexes (dropping the narrower originals so
-- insert write overhead does not grow):
--   chat_posts (topic_id, created_at, id)      — opening-post ORDER BY created_at, id LIMIT 1
--   chat_post_boosts (post_id, boosted_at desc) — latest/14-day boost lookup per post
--
-- Probe: supabase/tests/set-based-hot-reads.sql
-- Undo:  supabase/undo/20261203180000.sql
-- ============================================================================

-- 1. Narrow -> covering composite indexes (no net new index count) -----------

create index if not exists chat_posts_topic_time_id_idx
  on public.chat_posts (topic_id, created_at, id);
drop index if exists public.chat_posts_topic_time_idx;

create index if not exists chat_post_boosts_post_time_idx
  on public.chat_post_boosts (post_id, boosted_at desc);
drop index if exists public.chat_post_boosts_post_idx;

-- 2. browse_members: set-based org badges + InitPlan viewer & block checks ---

create or replace view public.browse_members with (security_barrier = true) as
with reps as (
  select
    r.member_id,
    jsonb_agg(
      jsonb_build_object(
        'id', o.id,
        'name', o.name,
        'short_code', o.short_code,
        'logo_path', o.logo_path
      )
      order by o.name, o.id
    ) as orgs
  from public.organization_representatives r
  join public.organizations o on o.id = r.organization_id
  where o.removed_at is null
  group by r.member_id
),
mentors as (
  select
    g.member_id,
    jsonb_agg(
      jsonb_build_object(
        'id', o.id,
        'name', o.name,
        'short_code', o.short_code,
        'logo_path', o.logo_path
      )
      order by o.is_the_club, o.name, o.id
    ) as orgs
  from public.organization_mentors g
  join public.organizations o on o.id = g.organization_id
  where o.removed_at is null
  group by g.member_id
)
select
  m.id,
  m.type,
  m.display_name,
  m.photo_path,
  m.photo_alt,
  m.avatar_color,
  m.city,
  m.state,
  m.level_range,
  m.exact_level,
  m.completeness,
  case
    when m.show_injury_date or m.id = (select auth.uid()) then m.injury_date
    else null::date
  end as injury_date,
  case
    when m.show_injury_date or m.id = (select auth.uid()) then m.injury_date_precision
    else null::text
  end as injury_date_precision,
  m.region,
  extract(year from age(m.birth_date::timestamptz))::integer as age,
  m.how_injured,
  m.bio,
  m.detail,
  m.gender,
  m.languages,
  m.independence,
  m.employment,
  m.field_of_work,
  m.education,
  m.education_when,
  m.marital_status,
  m.has_children,
  m.children_when,
  m.interests,
  m.topics,
  m.self_care,
  m.affiliations,
  m.wants_to_mentor,
  m.is_seed,
  m.is_admin,
  m.created_at,
  coalesce(reps.orgs, '[]'::jsonb) as represented_organizations,
  m.sports_equipment,
  m.grants,
  m.username::text as username,
  m.injury_type,
  m.condition_name,
  coalesce(mentors.orgs, '[]'::jsonb) as mentor_organizations,
  public.injury_stage(m.injury_date) as injury_stage,
  public.injury_band(m.injury_date) as injury_band
from public.members m
left join reps on reps.member_id = m.id
left join mentors on mentors.member_id = m.id
where m.show_in_browse
  and m.status = 'active'::text
  and (
    select exists (
      select 1
      from public.members viewer
      where viewer.id = (select auth.uid())
        and viewer.status = 'active'::text
    )
  )
  and not (
    m.id = any (
      coalesce(
        (
          select array_agg(x.id)
          from (
            select b.blocked_id as id
            from public.member_blocks b
            where b.blocker_id = (select auth.uid())
            union all
            select b.blocker_id as id
            from public.member_blocks b
            where b.blocked_id = (select auth.uid())
          ) x
        ),
        '{}'::uuid[]
      )
    )
  );

-- 3. event_attendees: direct members join + audience fast-path ---------------
-- Avoids evaluating browse_members' organization jsonb_agg/injury helpers for
-- every RSVP and skips can_see_event() for public/club events (as
-- event_rsvp_counts already does).

create or replace view public.event_attendees with (security_barrier = true) as
select
  r.event_id,
  r.status,
  r.created_at as rsvp_created_at,
  m.id as member_id,
  m.display_name,
  m.photo_path,
  m.photo_alt,
  m.avatar_color,
  m.city,
  m.level_range,
  m.exact_level,
  m.type,
  m.injury_type,
  m.condition_name
from public.event_rsvps r
join public.events e on e.id = r.event_id
join public.members m on m.id = r.member_id
where (
    select exists (
      select 1
      from public.members viewer
      where viewer.id = (select auth.uid())
        and viewer.status = 'active'::text
    )
  )
  and (e.audience in ('public', 'club') or public.can_see_event(r.event_id))
  and m.show_in_browse
  and m.status = 'active'::text
  and not (
    m.id = any (
      coalesce(
        (
          select array_agg(x.id)
          from (
            select b.blocked_id as id
            from public.member_blocks b
            where b.blocker_id = (select auth.uid())
            union all
            select b.blocker_id as id
            from public.member_blocks b
            where b.blocked_id = (select auth.uid())
          ) x
        ),
        '{}'::uuid[]
      )
    )
  );

-- 4. chat_room_stats: set-based per-room aggregations ------------------------

create or replace view public.chat_room_stats with (security_barrier = true) as
with rooms as materialized (
  select r.id
  from public.chat_rooms r
  where r.id = any ((select public.my_readable_room_ids())::text[])
),
room_topics as materialized (
  select t.id, t.room_id, t.author_id, t.is_question, t.reply_count, t.last_post_at
  from public.chat_topics t
  join rooms r on r.id = t.room_id
),
topic_agg as (
  select
    t.room_id,
    count(*) as topic_count,
    count(*) filter (where t.is_question) as question_count,
    coalesce(sum(t.reply_count), 0)::bigint as reply_count,
    max(t.last_post_at) as last_activity_at
  from room_topics t
  group by t.room_id
),
room_posts as materialized (
  select p.id, p.removed_at, t.id as topic_id, t.room_id, t.author_id as topic_author_id
  from public.chat_posts p
  join room_topics t on t.id = p.topic_id
),
post_agg as (
  select
    p.room_id,
    count(*) filter (where p.removed_at is null) as post_count
  from room_posts p
  group by p.room_id
),
member_agg as (
  select m.room_id, count(*) as member_count
  from public.chat_room_members m
  join rooms r on r.id = m.room_id
  group by m.room_id
),
seen_pairs as (
  select t.room_id, t.id as topic_id, tr.member_id
  from room_topics t
  join public.chat_topic_reads tr on tr.topic_id = t.id
  where tr.member_id is distinct from t.author_id
  union
  select p.room_id, p.topic_id, s.member_id
  from room_posts p
  join public.chat_post_views s on s.post_id = p.id
  where s.member_id is distinct from p.topic_author_id
  union
  select p.room_id, p.topic_id, l.member_id
  from room_posts p
  join public.chat_post_likes l on l.post_id = p.id
  where l.member_id is distinct from p.topic_author_id
  union
  select p.room_id, p.topic_id, x.member_id
  from room_posts p
  join public.chat_post_reactions x on x.target_id = p.id
  where x.member_id is distinct from p.topic_author_id
),
view_agg as (
  select room_id, count(*) as view_count
  from seen_pairs
  group by room_id
)
select
  r.id as room_id,
  coalesce(ta.topic_count, 0)::bigint as topic_count,
  coalesce(pa.post_count, 0)::bigint as post_count,
  coalesce(ma.member_count, 0)::bigint as member_count,
  coalesce(ta.question_count, 0)::bigint as question_count,
  coalesce(ta.reply_count, 0)::bigint as reply_count,
  coalesce(va.view_count, 0)::bigint as view_count,
  ta.last_activity_at
from rooms r
left join topic_agg ta on ta.room_id = r.id
left join post_agg pa on pa.room_id = r.id
left join member_agg ma on ma.room_id = r.id
left join view_agg va on va.room_id = r.id;

-- 5. home_topics_ranked: set-based ranking and reply preview selection -------

create or replace function public.home_topics_ranked(max_rows integer default 40)
returns table(topic_id uuid, rank double precision, previews jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select
      public.my_readable_room_ids() as rooms,
      private.my_hidden_member_ids() as hidden_members
  ),
  candidates as materialized (
    select t.id, t.author_id, t.last_post_at
    from public.chat_topics t
    join public.chat_rooms room on room.id = t.room_id
    cross join me
    where room.show_in_home
      and room.opened_at is not null
      and t.room_id = any (me.rooms)
      and not coalesce(t.author_id = any (me.hidden_members), false)
      and (
        not t.anonymous
        or not (t.id = any ((select private.my_hidden_anonymous_topic_ids())::uuid[]))
      )
    order by t.last_post_at desc, t.id desc
    limit 300
  ),
  openings as materialized (
    select
      c.id,
      c.author_id,
      c.last_post_at,
      first_post.id as first_post_id,
      case when first_post.removed_at is null then first_post.id end as opening_id
    from candidates c
    left join lateral (
      select p.id, p.removed_at
      from public.chat_posts p
      where p.topic_id = c.id
      order by p.created_at, p.id
      limit 1
    ) first_post on true
  ),
  opening_boosts as (
    select b.post_id, max(b.boosted_at) as max_boosted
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
    select
      o.id,
      o.first_post_id,
      o.last_post_at,
      (
        extract(epoch from greatest(o.last_post_at, b.max_boosted)) / 3600
        + 4 * least(greatest(coalesce(l.cnt, 0) - coalesce(d.cnt, 0), 0), 12)
      )::double precision as rank
    from openings o
    left join opening_boosts b on b.post_id = o.opening_id
    left join opening_likes l on l.post_id = o.opening_id
    left join opening_downs d on d.post_id = o.opening_id
    order by rank desc, o.last_post_at desc, o.id desc
    limit least(greatest(coalesce(max_rows, 40), 1), 100)
  ),
  reply_candidates as materialized (
    select r.id as topic_id, p.id, p.created_at
    from ranked r
    cross join me
    join public.chat_posts p on p.topic_id = r.id
    where r.first_post_id is not null
      and p.removed_at is null
      and (p.reply_to is null or p.reply_to = r.first_post_id)
      and p.id <> r.first_post_id
      and not coalesce(p.author_id = any (me.hidden_members), false)
      and (
        not p.anonymous
        or not (p.id = any ((select private.my_hidden_anonymous_post_ids())::uuid[]))
      )
  ),
  reply_likes as (
    select l.post_id, count(*) as cnt
    from public.chat_post_likes l
    join reply_candidates rc on rc.id = l.post_id
    group by l.post_id
  ),
  reply_downs as (
    select d.post_id, count(*) as cnt
    from public.chat_post_downvotes d
    join reply_candidates rc on rc.id = d.post_id
    group by d.post_id
  ),
  scored as (
    select
      rc.topic_id,
      rc.id,
      rc.created_at,
      (coalesce(rl.cnt, 0) - coalesce(rd.cnt, 0))::integer as score,
      row_number() over (partition by rc.topic_id order by rc.created_at desc, rc.id desc) as recency_rn,
      row_number() over (
        partition by rc.topic_id
        order by (coalesce(rl.cnt, 0) - coalesce(rd.cnt, 0)) desc, rc.created_at desc, rc.id desc
      ) as top_rn
    from reply_candidates rc
    left join reply_likes rl on rl.post_id = rc.id
    left join reply_downs rd on rd.post_id = rc.id
    where coalesce(rl.cnt, 0) - coalesce(rd.cnt, 0) >= 0
  ),
  scored_picks as (
    select
      s.topic_id,
      max(s.id::text) filter (where s.top_rn = 1 and s.score >= 1)::uuid as top_id,
      max(s.id::text) filter (where s.recency_rn = 1)::uuid as newest_id,
      max(s.id::text) filter (where s.recency_rn = 2)::uuid as second_newest_id
    from scored s
    where s.top_rn = 1 or s.recency_rn <= 2
    group by s.topic_id
  ),
  picked as (
    select
      r.id as topic_id,
      r.rank,
      r.last_post_at,
      sp.top_id,
      sp.newest_id,
      sp.second_newest_id
    from ranked r
    left join scored_picks sp on sp.topic_id = r.id
  ),
  assembled as (
    select
      p.topic_id,
      p.rank,
      p.last_post_at,
      p.top_id,
      p.newest_id,
      case
        when p.top_id is null then p.newest_id
        when p.newest_id is distinct from p.top_id then p.newest_id
        else p.second_newest_id
      end as second_id,
      case
        when p.top_id is null then p.second_newest_id
        else null::uuid
      end as third_id
    from picked p
  )
  select
    a.topic_id,
    a.rank,
    coalesce(
      jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind) order by x.ord)
        filter (where x.id is not null),
      '[]'::jsonb
    ) as previews
  from assembled a
  cross join lateral (values
    (1, a.top_id, 'top'),
    (2, a.second_id, case when a.second_id = a.newest_id then 'latest' else 'reply' end),
    (3, a.third_id, 'reply')
  ) as x(ord, id, kind)
  group by a.topic_id, a.rank, a.last_post_at
  order by a.rank desc, a.last_post_at desc, a.topic_id desc;
$$;

-- 6. chat_post_view_counts: set-based across all requested posts -------------

create or replace function public.chat_post_view_counts(post_ids uuid[])
returns table(post_id uuid, view_count bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with rooms as materialized (
    select public.my_readable_room_ids() as ids
  ),
  requested as materialized (
    select p.id, p.topic_id, p.author_id, p.created_at
    from public.chat_posts p
    where p.id = any (post_ids)
      and p.removed_at is null
  ),
  posts as materialized (
    select p.id, p.topic_id, p.author_id, p.created_at
    from requested p
    join public.chat_topics t on t.id = p.topic_id
    cross join rooms
    where t.room_id = any (rooms.ids)
  ),
  viewers as (
    select p.id as post_id, r.member_id
    from posts p
    join public.chat_topic_reads r
      on r.topic_id = p.topic_id and r.last_read_at >= p.created_at
    where r.member_id is distinct from p.author_id
    union all
    select p.id as post_id, s.member_id
    from posts p
    join public.chat_post_views s on s.post_id = p.id
    where s.member_id is distinct from p.author_id
    union all
    select p.id as post_id, l.member_id
    from posts p
    join public.chat_post_likes l on l.post_id = p.id
    where l.member_id is distinct from p.author_id
    union all
    select p.id as post_id, x.member_id
    from posts p
    join public.chat_post_reactions x on x.target_id = p.id
    where x.member_id is distinct from p.author_id
  ),
  counts as (
    select v.post_id, count(distinct v.member_id) as cnt
    from viewers v
    group by v.post_id
  )
  select p.id as post_id, coalesce(c.cnt, 0)::bigint as view_count
  from posts p
  left join counts c on c.post_id = p.id;
$$;

-- 7. Room topic lists: set-based view_count, unread, participants, rank ------

create or replace function public.chat_topics_for(room text)
returns table(
  id uuid,
  room_id text,
  title text,
  author_id uuid,
  created_at timestamptz,
  last_post_at timestamptz,
  reply_count integer,
  view_count bigint,
  unread boolean,
  participant_ids uuid[]
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select
      auth.uid() as id,
      public.chat_room_is_readable(room) as readable,
      private.my_hidden_member_ids() as hidden_members
  ),
  page as materialized (
    select t.id, t.room_id, t.title, t.author_id, t.created_at, t.last_post_at, t.reply_count
    from public.chat_topics t
    cross join me
    where me.readable
      and t.room_id = room
      and not coalesce(t.author_id = any (me.hidden_members), false)
      and (
        not t.anonymous
        or not (t.id = any ((select private.my_hidden_anonymous_topic_ids())::uuid[]))
      )
  ),
  page_posts as materialized (
    select p.id, p.topic_id, p.author_id, p.created_at, p.removed_at, t.author_id as topic_author_id
    from public.chat_posts p
    join page t on t.id = p.topic_id
  ),
  view_counts as (
    select v.topic_id, count(distinct v.member_id) as cnt
    from (
      select t.id as topic_id, tr.member_id
      from page t
      join public.chat_topic_reads tr on tr.topic_id = t.id
      where tr.member_id is distinct from t.author_id
      union all
      select p.topic_id, s.member_id
      from page_posts p
      join public.chat_post_views s on s.post_id = p.id
      where s.member_id is distinct from p.topic_author_id
      union all
      select p.topic_id, l.member_id
      from page_posts p
      join public.chat_post_likes l on l.post_id = p.id
      where l.member_id is distinct from p.topic_author_id
      union all
      select p.topic_id, x.member_id
      from page_posts p
      join public.chat_post_reactions x on x.target_id = p.id
      where x.member_id is distinct from p.topic_author_id
    ) v
    group by v.topic_id
  ),
  my_reads as (
    select r.topic_id, r.last_read_at
    from public.chat_topic_reads r
    join page t on t.id = r.topic_id
    where r.member_id = (select id from me)
  ),
  participants as (
    select
      s.topic_id,
      array_agg(s.author_id order by s.first_at, s.author_id) as ids
    from (
      select
        p.topic_id,
        p.author_id,
        min(p.created_at) as first_at,
        row_number() over (partition by p.topic_id order by min(p.created_at), p.author_id) as rn
      from page_posts p
      cross join me
      where p.author_id is not null
        and p.removed_at is null
        and not (p.author_id = any (me.hidden_members))
      group by p.topic_id, p.author_id
    ) s
    where s.rn <= 4
    group by s.topic_id
  )
  select
    t.id,
    t.room_id,
    t.title,
    t.author_id,
    t.created_at,
    t.last_post_at,
    t.reply_count,
    coalesce(vc.cnt, 0)::bigint as view_count,
    t.last_post_at > coalesce(mr.last_read_at, '-infinity'::timestamptz) as unread,
    coalesce(pt.ids, '{}'::uuid[]) as participant_ids
  from page t
  left join view_counts vc on vc.topic_id = t.id
  left join my_reads mr on mr.topic_id = t.id
  left join participants pt on pt.topic_id = t.id
  order by t.last_post_at desc;
$$;

create or replace function public.chat_topics_page(
  room text,
  max_rows integer default 40,
  before_at timestamptz default null,
  before_id uuid default null
)
returns table(
  id uuid,
  room_id text,
  title text,
  author_id uuid,
  created_at timestamptz,
  last_post_at timestamptz,
  reply_count integer,
  view_count bigint,
  unread boolean,
  participant_ids uuid[]
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select
      auth.uid() as id,
      public.chat_room_is_readable(room) as readable,
      private.my_hidden_member_ids() as hidden_members
  ),
  page as materialized (
    select t.id, t.room_id, t.title, t.author_id, t.created_at, t.last_post_at, t.reply_count
    from public.chat_topics t
    cross join me
    where me.readable
      and t.room_id = room
      and not coalesce(t.author_id = any (me.hidden_members), false)
      and (
        not t.anonymous
        or not (t.id = any ((select private.my_hidden_anonymous_topic_ids())::uuid[]))
      )
      and (
        before_at is null
        or t.last_post_at < before_at
        or (t.last_post_at = before_at and t.id < before_id)
      )
    order by t.last_post_at desc, t.id desc
    limit least(greatest(coalesce(max_rows, 40), 1), 200)
  ),
  page_posts as materialized (
    select p.id, p.topic_id, p.author_id, p.created_at, p.removed_at, t.author_id as topic_author_id
    from public.chat_posts p
    join page t on t.id = p.topic_id
  ),
  view_counts as (
    select v.topic_id, count(distinct v.member_id) as cnt
    from (
      select t.id as topic_id, tr.member_id
      from page t
      join public.chat_topic_reads tr on tr.topic_id = t.id
      where tr.member_id is distinct from t.author_id
      union all
      select p.topic_id, s.member_id
      from page_posts p
      join public.chat_post_views s on s.post_id = p.id
      where s.member_id is distinct from p.topic_author_id
      union all
      select p.topic_id, l.member_id
      from page_posts p
      join public.chat_post_likes l on l.post_id = p.id
      where l.member_id is distinct from p.topic_author_id
      union all
      select p.topic_id, x.member_id
      from page_posts p
      join public.chat_post_reactions x on x.target_id = p.id
      where x.member_id is distinct from p.topic_author_id
    ) v
    group by v.topic_id
  ),
  my_reads as (
    select r.topic_id, r.last_read_at
    from public.chat_topic_reads r
    join page t on t.id = r.topic_id
    where r.member_id = (select id from me)
  ),
  participants as (
    select
      s.topic_id,
      array_agg(s.author_id order by s.first_at, s.author_id) as ids
    from (
      select
        p.topic_id,
        p.author_id,
        min(p.created_at) as first_at,
        row_number() over (partition by p.topic_id order by min(p.created_at), p.author_id) as rn
      from page_posts p
      cross join me
      where p.author_id is not null
        and p.removed_at is null
        and not (p.author_id = any (me.hidden_members))
      group by p.topic_id, p.author_id
    ) s
    where s.rn <= 4
    group by s.topic_id
  )
  select
    t.id,
    t.room_id,
    t.title,
    t.author_id,
    t.created_at,
    t.last_post_at,
    t.reply_count,
    coalesce(vc.cnt, 0)::bigint as view_count,
    t.last_post_at > coalesce(mr.last_read_at, '-infinity'::timestamptz) as unread,
    coalesce(pt.ids, '{}'::uuid[]) as participant_ids
  from page t
  left join view_counts vc on vc.topic_id = t.id
  left join my_reads mr on mr.topic_id = t.id
  left join participants pt on pt.topic_id = t.id
  order by t.last_post_at desc, t.id desc;
$$;

create or replace function public.chat_topics_ranked(
  room text,
  max_rows integer default 40,
  skip integer default 0
)
returns table(
  id uuid,
  room_id text,
  title text,
  author_id uuid,
  created_at timestamptz,
  last_post_at timestamptz,
  reply_count integer,
  view_count bigint,
  unread boolean,
  participant_ids uuid[],
  score integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select
      auth.uid() as id,
      public.chat_room_is_readable(room) as readable,
      private.my_hidden_member_ids() as hidden_members
  ),
  topics as materialized (
    select
      t.id,
      t.room_id,
      t.title,
      t.author_id,
      t.created_at,
      t.last_post_at,
      t.reply_count,
      case when fp.removed_at is null then fp.id end as opening_id
    from public.chat_topics t
    cross join me
    left join lateral (
      select p.id, p.removed_at
      from public.chat_posts p
      where p.topic_id = t.id
      order by p.created_at, p.id
      limit 1
    ) fp on true
    where me.readable
      and t.room_id = room
      and not coalesce(t.author_id = any (me.hidden_members), false)
      and (
        not t.anonymous
        or not (t.id = any ((select private.my_hidden_anonymous_topic_ids())::uuid[]))
      )
  ),
  opening_boosts as (
    select b.post_id, max(b.boosted_at) as max_boosted
    from public.chat_post_boosts b
    join topics t on t.opening_id = b.post_id
    group by b.post_id
  ),
  opening_likes as (
    select
      l.post_id,
      count(*) as all_cnt,
      count(*) filter (where l.member_id is distinct from t.author_id) as other_cnt
    from public.chat_post_likes l
    join topics t on t.opening_id = l.post_id
    group by l.post_id
  ),
  opening_downs as (
    select d.post_id, count(*) as cnt
    from public.chat_post_downvotes d
    join topics t on t.opening_id = d.post_id
    group by d.post_id
  ),
  page as materialized (
    select
      t.id,
      t.room_id,
      t.title,
      t.author_id,
      t.created_at,
      t.last_post_at,
      t.reply_count,
      (
        extract(epoch from greatest(t.last_post_at, b.max_boosted)) / 3600
        + 4 * least(greatest(coalesce(l.other_cnt, 0) - coalesce(d.cnt, 0), 0), 12)
      )::double precision as rank,
      case
        when t.opening_id is null then 0
        else (coalesce(l.all_cnt, 0) - coalesce(d.cnt, 0))::integer
      end as score
    from topics t
    left join opening_boosts b on b.post_id = t.opening_id
    left join opening_likes l on l.post_id = t.opening_id
    left join opening_downs d on d.post_id = t.opening_id
    order by rank desc, t.last_post_at desc, t.id desc
    offset greatest(coalesce(skip, 0), 0)
    limit least(greatest(coalesce(max_rows, 40), 1), 200)
  ),
  page_posts as materialized (
    select p.id, p.topic_id, p.author_id, p.created_at, p.removed_at, t.author_id as topic_author_id
    from public.chat_posts p
    join page t on t.id = p.topic_id
  ),
  view_counts as (
    select v.topic_id, count(distinct v.member_id) as cnt
    from (
      select t.id as topic_id, tr.member_id
      from page t
      join public.chat_topic_reads tr on tr.topic_id = t.id
      where tr.member_id is distinct from t.author_id
      union all
      select p.topic_id, s.member_id
      from page_posts p
      join public.chat_post_views s on s.post_id = p.id
      where s.member_id is distinct from p.topic_author_id
      union all
      select p.topic_id, l.member_id
      from page_posts p
      join public.chat_post_likes l on l.post_id = p.id
      where l.member_id is distinct from p.topic_author_id
      union all
      select p.topic_id, x.member_id
      from page_posts p
      join public.chat_post_reactions x on x.target_id = p.id
      where x.member_id is distinct from p.topic_author_id
    ) v
    group by v.topic_id
  ),
  my_reads as (
    select r.topic_id, r.last_read_at
    from public.chat_topic_reads r
    join page t on t.id = r.topic_id
    where r.member_id = (select id from me)
  ),
  participants as (
    select
      s.topic_id,
      array_agg(s.author_id order by s.first_at, s.author_id) as ids
    from (
      select
        p.topic_id,
        p.author_id,
        min(p.created_at) as first_at,
        row_number() over (partition by p.topic_id order by min(p.created_at), p.author_id) as rn
      from page_posts p
      cross join me
      where p.author_id is not null
        and p.removed_at is null
        and not (p.author_id = any (me.hidden_members))
      group by p.topic_id, p.author_id
    ) s
    where s.rn <= 4
    group by s.topic_id
  )
  select
    t.id,
    t.room_id,
    t.title,
    t.author_id,
    t.created_at,
    t.last_post_at,
    t.reply_count,
    coalesce(vc.cnt, 0)::bigint as view_count,
    t.last_post_at > coalesce(mr.last_read_at, '-infinity'::timestamptz) as unread,
    coalesce(pt.ids, '{}'::uuid[]) as participant_ids,
    t.score
  from page t
  left join view_counts vc on vc.topic_id = t.id
  left join my_reads mr on mr.topic_id = t.id
  left join participants pt on pt.topic_id = t.id
  order by t.rank desc, t.last_post_at desc, t.id desc;
$$;

-- 8. Additional index widening & redundant-index cleanup (net -1 index) ------

create index if not exists chat_messages_thread_time_id_idx
  on public.chat_messages (thread_id, created_at, id);
drop index if exists public.chat_messages_thread_time_idx;

-- Exact prefix of both events_feed_id_external_id_key and events_detail_freshness_idx.
drop index if exists public.events_feed_id_idx;

-- 9. chat_authors & events_to_ask: InitPlan block checks + security_barrier --

create or replace view public.chat_authors with (security_barrier = true) as
select
  m.id,
  m.display_name,
  m.photo_path,
  m.photo_alt,
  m.avatar_color,
  m.level_range,
  m.exact_level,
  m.is_admin,
  (
    m.show_in_browse
    and m.status = 'active'::text
    and not (
      m.id = any (
        coalesce(
          (
            select array_agg(x.id)
            from (
              select b.blocked_id as id
              from public.member_blocks b
              where b.blocker_id = (select auth.uid())
              union all
              select b.blocker_id as id
              from public.member_blocks b
              where b.blocked_id = (select auth.uid())
            ) x
          ),
          '{}'::uuid[]
        )
      )
    )
  ) as has_profile,
  m.username::text as username,
  m.injury_type,
  m.condition_name,
  public.injury_stage(m.injury_date) as injury_stage,
  public.injury_band(m.injury_date) as injury_band
from public.members m
where (select public.is_member());

create or replace view public.events_to_ask with (security_barrier = true) as
select
  e.id,
  e.short_link,
  e.title,
  e.description,
  e.description_html,
  e.detail_summary,
  e.start_time,
  e.end_time,
  e.location,
  e.city,
  null::text as url,
  null::text as registration_url,
  e.event_format,
  e.organization_id,
  e.host_name,
  e.feed_id,
  e.series_id,
  e.photo_path,
  e.photo_alt,
  e.more_photos,
  e.timezone,
  e.all_day,
  e.state,
  e.audience,
  null::jsonb as admin_override,
  null::jsonb as feed_values,
  null::text as meeting_url,
  e.postal_code,
  e.cancelled_at,
  e.open_to_asks,
  case
    when e.event_format = 'in_person'::text then e.access_details
    else null::text
  end as access_details,
  e.location_precision,
  e.created_at,
  e.updated_at
from public.events e
where e.open_to_asks
  and e.audience = any (array['people'::text, 'groups'::text])
  and (select public.is_member())
  and not public.can_see_event(e.id)
  and not coalesce(
    e.added_by = any (
      coalesce(
        (
          select array_agg(x.id)
          from (
            select b.blocked_id as id
            from public.member_blocks b
            where b.blocker_id = (select auth.uid())
            union all
            select b.blocker_id as id
            from public.member_blocks b
            where b.blocked_id = (select auth.uid())
          ) x
        ),
        '{}'::uuid[]
      )
    ),
    false
  );

-- 10. home_topics_shown: set-based filtering and sorting ---------------------

create or replace function public.home_topics_shown(
  p_show text default 'all',
  p_sort text default 'ranking',
  max_rows integer default 40
)
returns table(topic_id uuid, ord integer)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select
      auth.uid() as id,
      public.my_readable_room_ids() as rooms,
      private.my_hidden_member_ids() as hidden_members
  ),
  org_peers as materialized (
    select distinct theirs.member_id
    from public.organization_follows mine
    join public.organization_follows theirs
      on theirs.organization_id = mine.organization_id
    cross join me
    where p_show = 'orgs'
      and mine.member_id = me.id
  ),
  replied_topics as materialized (
    select distinct p.topic_id
    from public.chat_posts p
    cross join me
    where p_show = 'replied'
      and p.author_id = me.id
      and p.removed_at is null
      and p.id <> (
        select f.id
        from public.chat_posts f
        where f.topic_id = p.topic_id
        order by f.created_at, f.id
        limit 1
      )
  ),
  candidates as materialized (
    select t.id, t.author_id, t.created_at, t.last_post_at, t.reply_count
    from public.chat_topics t
    join public.chat_rooms room on room.id = t.room_id
    cross join me
    where room.show_in_home
      and room.opened_at is not null
      and t.room_id = any (me.rooms)
      and not coalesce(t.author_id = any (me.hidden_members), false)
      and (
        not t.anonymous
        or not (t.id = any ((select private.my_hidden_anonymous_topic_ids())::uuid[]))
      )
      and case p_show
        when 'mine' then t.author_id = me.id
        when 'replied' then exists (select 1 from replied_topics rt where rt.topic_id = t.id)
        when 'orgs' then t.author_id is distinct from me.id
          and exists (select 1 from org_peers op where op.member_id = t.author_id)
        else true
      end
    order by case when p_sort = 'newest' then t.created_at else t.last_post_at end desc, t.id desc
    limit 300
  ),
  cand_posts as materialized (
    select p.id, p.topic_id, p.author_id, p.removed_at, c.author_id as topic_author_id
    from public.chat_posts p
    join candidates c on c.id = p.topic_id
    where p_sort in ('views', 'engaged')
  ),
  view_counts as (
    select v.topic_id, count(distinct v.member_id) as cnt
    from (
      select c.id as topic_id, tr.member_id
      from candidates c
      join public.chat_topic_reads tr on tr.topic_id = c.id
      where p_sort = 'views' and tr.member_id is distinct from c.author_id
      union all
      select p.topic_id, s.member_id
      from cand_posts p
      join public.chat_post_views s on s.post_id = p.id
      where p_sort = 'views' and s.member_id is distinct from p.topic_author_id
      union all
      select p.topic_id, l.member_id
      from cand_posts p
      join public.chat_post_likes l on l.post_id = p.id
      where p_sort = 'views' and l.member_id is distinct from p.topic_author_id
      union all
      select p.topic_id, x.member_id
      from cand_posts p
      join public.chat_post_reactions x on x.target_id = p.id
      where p_sort = 'views' and x.member_id is distinct from p.topic_author_id
    ) v
    group by v.topic_id
  ),
  engaged_counts as (
    select e.topic_id, count(distinct e.member_id) as cnt
    from (
      select p.topic_id, p.author_id as member_id
      from cand_posts p
      where p_sort = 'engaged'
        and p.removed_at is null
        and p.author_id is not null
        and p.author_id is distinct from p.topic_author_id
      union all
      select p.topic_id, l.member_id
      from cand_posts p
      join public.chat_post_likes l on l.post_id = p.id
      where p_sort = 'engaged'
        and l.member_id is not null
        and l.member_id is distinct from p.topic_author_id
      union all
      select p.topic_id, d.member_id
      from cand_posts p
      join public.chat_post_downvotes d on d.post_id = p.id
      where p_sort = 'engaged'
        and d.member_id is not null
        and d.member_id is distinct from p.topic_author_id
      union all
      select p.topic_id, x.member_id
      from cand_posts p
      join public.chat_post_reactions x on x.target_id = p.id
      where p_sort = 'engaged'
        and x.member_id is not null
        and x.member_id is distinct from p.topic_author_id
    ) e
    group by e.topic_id
  ),
  openings as materialized (
    select
      c.id,
      c.author_id,
      fp.id as first_post_id,
      case when fp.removed_at is null then fp.id end as opening_id
    from candidates c
    left join lateral (
      select p.id, p.removed_at
      from public.chat_posts p
      where p.topic_id = c.id
      order by p.created_at, p.id
      limit 1
    ) fp on true
    where coalesce(p_sort, 'ranking') not in ('newest', 'replies', 'most_replies', 'views', 'engaged')
  ),
  upvote_counts as (
    select l.post_id, count(*) as cnt
    from public.chat_post_likes l
    join openings o on o.first_post_id = l.post_id
    where p_sort = 'upvotes'
    group by l.post_id
  ),
  rank_boosts as (
    select b.post_id, max(b.boosted_at) as max_boosted
    from public.chat_post_boosts b
    join openings o on o.opening_id = b.post_id
    where coalesce(p_sort, 'ranking') not in ('newest', 'replies', 'most_replies', 'views', 'upvotes', 'engaged')
    group by b.post_id
  ),
  rank_likes as (
    select l.post_id, count(*) as cnt
    from public.chat_post_likes l
    join openings o on o.opening_id = l.post_id
    where coalesce(p_sort, 'ranking') not in ('newest', 'replies', 'most_replies', 'views', 'upvotes', 'engaged')
      and l.member_id is distinct from o.author_id
    group by l.post_id
  ),
  rank_downs as (
    select d.post_id, count(*) as cnt
    from public.chat_post_downvotes d
    join openings o on o.opening_id = d.post_id
    where coalesce(p_sort, 'ranking') not in ('newest', 'replies', 'most_replies', 'views', 'upvotes', 'engaged')
    group by d.post_id
  ),
  keyed as (
    select
      c.id,
      case p_sort
        when 'newest' then extract(epoch from c.created_at)
        when 'replies' then extract(epoch from c.last_post_at)
        when 'most_replies' then c.reply_count
        when 'views' then coalesce(vc.cnt, 0)
        when 'upvotes' then coalesce(uc.cnt, 0)
        when 'engaged' then coalesce(ec.cnt, 0)
        else (
          extract(epoch from greatest(c.last_post_at, rb.max_boosted)) / 3600
          + 4 * least(greatest(coalesce(rl.cnt, 0) - coalesce(rd.cnt, 0), 0), 12)
        )
      end::double precision as sort_key,
      c.last_post_at
    from candidates c
    left join view_counts vc on vc.topic_id = c.id
    left join engaged_counts ec on ec.topic_id = c.id
    left join openings o on o.id = c.id
    left join upvote_counts uc on uc.post_id = o.first_post_id
    left join rank_boosts rb on rb.post_id = o.opening_id
    left join rank_likes rl on rl.post_id = o.opening_id
    left join rank_downs rd on rd.post_id = o.opening_id
  )
  select
    k.id,
    (row_number() over (order by k.sort_key desc, k.last_post_at desc, k.id desc))::integer
  from keyed k
  order by k.sort_key desc, k.last_post_at desc, k.id desc
  limit least(greatest(coalesce(max_rows, 40), 1), 100);
$$;

-- 11. Unread & thread reads: short-circuit already-read threads ---------------

create or replace function public.chat_unread_count()
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::int
    from public.chat_thread_members mine
    join public.chat_threads t on t.id = mine.thread_id
   where mine.member_id = (select auth.uid())
     and t.last_message_at > mine.last_read_at
     and exists (
       select 1 from public.chat_messages n
        where n.thread_id = mine.thread_id
          and n.created_at > mine.last_read_at
          and n.author_id is distinct from (select auth.uid())
     )
     and not (t.kind = 'direct' and exists (
       select 1 from public.chat_thread_members o
        where o.thread_id = t.id
          and o.member_id = any ((select public.my_blocked_member_ids())::uuid[])
     ))
     and not exists (
       select 1 from public.chat_thread_mutes q
        where q.thread_id = mine.thread_id and q.member_id = (select auth.uid())
     );
$$;

create or replace function private.my_badge_counts_pass(
  p_rows integer,
  OUT chat_unread integer,
  OUT unseen integer,
  OUT unseen_outside_chat integer,
  OUT icon_kinds integer,
  OUT candidates integer,
  OUT shown_all integer,
  OUT shown_outside integer,
  OUT oldest timestamp with time zone,
  OUT oldest_outside timestamp with time zone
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
     where t.last_message_at > mine.last_read_at
       and exists (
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

create or replace function public.chat_my_threads()
returns table(
  id uuid,
  kind text,
  name text,
  event_id uuid,
  created_at timestamp with time zone,
  last_message_at timestamp with time zone,
  member_count bigint,
  other_member_id uuid,
  last_body text,
  last_author_id uuid,
  last_at timestamp with time zone,
  last_removed boolean,
  unread boolean,
  photo_path text,
  last_notice text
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
    case
      when t.last_message_at <= mine.last_read_at or newest.created_at is null or newest.created_at <= mine.last_read_at then false
      when newest.author_id is distinct from me.id then true
      else exists (
        select 1
          from public.chat_messages n
         where n.thread_id = t.id
           and n.created_at > mine.last_read_at
           and n.author_id is distinct from me.id
           and not coalesce(n.author_id = any(me.hidden), false)
      )
    end as unread,
    t.photo_path,
    newest.notice as last_notice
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
  where not (t.kind = 'direct' and coalesce(r.has_blocked, false))
  order by t.last_message_at desc;
$$;

-- 12. chat_mark_posts_seen: skip already-seen writes + evaluate perms once ---

create or replace function public.chat_mark_posts_seen(post_ids uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  with me as materialized (
    select
      auth.uid() as id,
      public.is_active_member() as active,
      public.my_readable_room_ids() as rooms
  ),
  requested as materialized (
    select p.id, p.topic_id
    from public.chat_posts p
    cross join me
    where me.active
      and p.id = any (post_ids[1:200])
      and p.removed_at is null
      and p.author_id is distinct from me.id
  )
  insert into public.chat_post_views (post_id, member_id)
  select p.id, me.id
  from requested p
  join public.chat_topics t on t.id = p.topic_id
  cross join me
  where t.room_id = any (me.rooms)
    and not exists (
      select 1 from public.chat_post_views v
      where v.post_id = p.id and v.member_id = me.id
    )
  on conflict do nothing;
$$;

-- 13. chat_post_scores: PK-first lookup so chat_topics is never scanned ------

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
  requested as materialized (
    select p.id, p.topic_id
      from public.chat_posts p
     where p.id = any (post_ids[1:1000])
  ),
  posts as materialized (
    select p.id
      from requested p
      join public.chat_topics t on t.id = p.topic_id
      cross join me
     where t.room_id = any (me.rooms)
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

-- 14. map_peer_cities: avoid browse_members org jsonb_agg overhead -----------

create or replace function public.map_peer_cities()
returns table(city text, state text, latitude double precision, longitude double precision, member_ids uuid[])
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select
      auth.uid() as id,
      exists (
        select 1 from public.members viewer
        where viewer.id = auth.uid() and viewer.status = 'active'::text
      ) as active,
      coalesce(
        (
          select array_agg(x.id)
          from (
            select b.blocked_id as id from public.member_blocks b where b.blocker_id = auth.uid()
            union all
            select b.blocker_id as id from public.member_blocks b where b.blocked_id = auth.uid()
          ) x
        ),
        '{}'::uuid[]
      ) as blocked
  ),
  placed as (
    select m.id, btrim(m.city) as city, m.state, at.latitude, at.longitude
    from public.members m
    join private.member_places at on at.member_id = m.id
    cross join me
    where m.show_on_map
      and m.status = 'active'::text
      and (
        (me.active and m.show_in_browse and not (m.id = any (me.blocked)))
        or m.id = me.id
      )
  )
  select
    mode() within group (order by p.city collate "C"),
    p.state,
    p.latitude,
    p.longitude,
    array_agg(p.id order by p.id)
  from placed p
  group by p.state, p.latitude, p.longitude;
$$;
