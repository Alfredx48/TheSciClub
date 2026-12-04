-- Undo 20261203180000_set_based_hot_reads.sql (captured from live schema)

drop index if exists public.chat_posts_topic_time_id_idx;
create index if not exists chat_posts_topic_time_idx on public.chat_posts (topic_id, created_at);
drop index if exists public.chat_post_boosts_post_time_idx;
create index if not exists chat_post_boosts_post_idx on public.chat_post_boosts (post_id);

create or replace view public.browse_members with (security_barrier = true) as
 SELECT id,
    type,
    display_name,
    photo_path,
    photo_alt,
    avatar_color,
    city,
    state,
    level_range,
    exact_level,
    completeness,
        CASE
            WHEN show_injury_date OR id = auth.uid() THEN injury_date
            ELSE NULL::date
        END AS injury_date,
        CASE
            WHEN show_injury_date OR id = auth.uid() THEN injury_date_precision
            ELSE NULL::text
        END AS injury_date_precision,
    region,
    EXTRACT(year FROM age(birth_date::timestamp with time zone))::integer AS age,
    how_injured,
    bio,
    detail,
    gender,
    languages,
    independence,
    employment,
    field_of_work,
    education,
    education_when,
    marital_status,
    has_children,
    children_when,
    interests,
    topics,
    self_care,
    affiliations,
    wants_to_mentor,
    is_seed,
    is_admin,
    created_at,
    COALESCE(( SELECT jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'short_code', o.short_code, 'logo_path', o.logo_path) ORDER BY o.name, o.id) AS jsonb_agg
           FROM organization_representatives r
             JOIN organizations o ON o.id = r.organization_id
          WHERE r.member_id = m.id AND o.removed_at IS NULL), '[]'::jsonb) AS represented_organizations,
    sports_equipment,
    grants,
    username::text AS username,
    injury_type,
    condition_name,
    COALESCE(( SELECT jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'short_code', o.short_code, 'logo_path', o.logo_path) ORDER BY o.is_the_club, o.name, o.id) AS jsonb_agg
           FROM organization_mentors g
             JOIN organizations o ON o.id = g.organization_id
          WHERE g.member_id = m.id AND o.removed_at IS NULL), '[]'::jsonb) AS mentor_organizations,
    injury_stage(injury_date) AS injury_stage,
    injury_band(injury_date) AS injury_band
   FROM members m
  WHERE show_in_browse AND status = 'active'::text AND (EXISTS ( SELECT 1
           FROM members viewer
          WHERE viewer.id = auth.uid() AND viewer.status = 'active'::text)) AND NOT (EXISTS ( SELECT 1
           FROM member_blocks b
          WHERE b.blocker_id = auth.uid() AND b.blocked_id = m.id OR b.blocker_id = m.id AND b.blocked_id = auth.uid()));

create or replace view public.event_attendees with (security_barrier = true) as
 SELECT r.event_id,
    r.status,
    r.created_at AS rsvp_created_at,
    m.id AS member_id,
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
   FROM event_rsvps r
     JOIN browse_members m ON m.id = r.member_id
  WHERE can_see_event(r.event_id);

create or replace view public.chat_room_stats with (security_barrier = true) as
 SELECT id AS room_id,
    ( SELECT count(*) AS count
           FROM chat_topics t
          WHERE t.room_id = r.id) AS topic_count,
    ( SELECT count(*) AS count
           FROM chat_posts p
             JOIN chat_topics t ON t.id = p.topic_id
          WHERE t.room_id = r.id AND p.removed_at IS NULL) AS post_count,
    ( SELECT count(*) AS count
           FROM chat_room_members m
          WHERE m.room_id = r.id) AS member_count,
    ( SELECT count(*) AS count
           FROM chat_topics t
          WHERE t.room_id = r.id AND t.is_question) AS question_count,
    ( SELECT COALESCE(sum(t.reply_count), 0::bigint) AS "coalesce"
           FROM chat_topics t
          WHERE t.room_id = r.id) AS reply_count,
    ( SELECT count(*) AS count
           FROM ( SELECT t.id,
                    tr.member_id
                   FROM chat_topics t
                     JOIN chat_topic_reads tr ON tr.topic_id = t.id
                  WHERE t.room_id = r.id AND tr.member_id IS DISTINCT FROM t.author_id
                UNION
                 SELECT t.id,
                    s.member_id
                   FROM chat_topics t
                     JOIN chat_posts p ON p.topic_id = t.id
                     JOIN chat_post_views s ON s.post_id = p.id
                  WHERE t.room_id = r.id AND s.member_id IS DISTINCT FROM t.author_id
                UNION
                 SELECT t.id,
                    l.member_id
                   FROM chat_topics t
                     JOIN chat_posts p ON p.topic_id = t.id
                     JOIN chat_post_likes l ON l.post_id = p.id
                  WHERE t.room_id = r.id AND l.member_id IS DISTINCT FROM t.author_id
                UNION
                 SELECT t.id,
                    x.member_id
                   FROM chat_topics t
                     JOIN chat_posts p ON p.topic_id = t.id
                     JOIN chat_post_reactions x ON x.target_id = p.id
                  WHERE t.room_id = r.id AND x.member_id IS DISTINCT FROM t.author_id) seen) AS view_count,
    ( SELECT max(t.last_post_at) AS max
           FROM chat_topics t
          WHERE t.room_id = r.id) AS last_activity_at
   FROM chat_rooms r
  WHERE chat_room_is_readable(id);

CREATE OR REPLACE FUNCTION public.home_topics_ranked(max_rows integer DEFAULT 40)
 RETURNS TABLE(topic_id uuid, rank double precision, previews jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.chat_post_view_counts(post_ids uuid[])
 RETURNS TABLE(post_id uuid, view_count bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.id,
    (select count(distinct v.member_id) from (
       select r.member_id from public.chat_topic_reads r
         where r.topic_id = p.topic_id and r.last_read_at >= p.created_at
       union all
       select s.member_id from public.chat_post_views s where s.post_id = p.id
       union all
       select l.member_id from public.chat_post_likes l where l.post_id = p.id
       union all
       select x.member_id from public.chat_post_reactions x where x.target_id = p.id
     ) v
     where v.member_id is distinct from p.author_id)
  from public.chat_posts p
  join public.chat_topics t on t.id = p.topic_id
  where p.id = any(post_ids)
    and p.removed_at is null
    and public.chat_room_is_readable(t.room_id);
$function$
;

CREATE OR REPLACE FUNCTION public.chat_topics_for(room text)
 RETURNS TABLE(id uuid, room_id text, title text, author_id uuid, created_at timestamp with time zone, last_post_at timestamp with time zone, reply_count integer, view_count bigint, unread boolean, participant_ids uuid[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with hidden as (select private.my_hidden_member_ids() as ids)
  select
    t.id,
    t.room_id,
    t.title,
    t.author_id,
    t.created_at,
    t.last_post_at,
    t.reply_count,
    (select count(distinct v.member_id) from (
       select tr.member_id from public.chat_topic_reads tr where tr.topic_id = t.id
       union all
       select s.member_id from public.chat_post_views s
         join public.chat_posts p on p.id = s.post_id where p.topic_id = t.id
       union all
       select l.member_id from public.chat_post_likes l
         join public.chat_posts p on p.id = l.post_id where p.topic_id = t.id
       union all
       select x.member_id from public.chat_post_reactions x
         join public.chat_posts p on p.id = x.target_id where p.topic_id = t.id
     ) v
     where v.member_id is distinct from t.author_id) as view_count,
    t.last_post_at > coalesce(
      (select r.last_read_at from public.chat_topic_reads r
        where r.topic_id = t.id and r.member_id = auth.uid()),
      '-infinity'::timestamptz
    ) as unread,
    (
      select coalesce(array_agg(s.author_id order by s.first_at), '{}'::uuid[])
      from (
        select p.author_id, min(p.created_at) as first_at
        from public.chat_posts p
        where p.topic_id = t.id and p.author_id is not null and p.removed_at is null
          and not (p.author_id = any (hidden.ids))
        group by p.author_id
        order by min(p.created_at)
        limit 4
      ) s
    ) as participant_ids
  from public.chat_topics t
  cross join hidden
  where t.room_id = room
    -- Definer: this is the only thing between a member and a closed room.
    and public.chat_room_is_readable(room)
    and not coalesce(t.author_id = any (hidden.ids), false) and not (t.anonymous and t.id = any ((select private.my_hidden_anonymous_topic_ids())::uuid[]))
  order by t.last_post_at desc;
$function$
;

CREATE OR REPLACE FUNCTION public.chat_topics_page(room text, max_rows integer DEFAULT 40, before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, before_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, room_id text, title text, author_id uuid, created_at timestamp with time zone, last_post_at timestamp with time zone, reply_count integer, view_count bigint, unread boolean, participant_ids uuid[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with hidden as (select private.my_hidden_member_ids() as ids),
  page as materialized (
    select t.*
    from public.chat_topics t
    cross join hidden
    where t.room_id = room
      -- Definer: the only thing between a member and a closed room.
      and public.chat_room_is_readable(room)
      and not coalesce(t.author_id = any (hidden.ids), false) and not (t.anonymous and t.id = any ((select private.my_hidden_anonymous_topic_ids())::uuid[]))
      and (before_at is null
           or t.last_post_at < before_at
           or (t.last_post_at = before_at and t.id < before_id))
    order by t.last_post_at desc, t.id desc
    limit least(greatest(coalesce(max_rows, 40), 1), 200)
  )
  select
    t.id,
    t.room_id,
    t.title,
    t.author_id,
    t.created_at,
    t.last_post_at,
    t.reply_count,
    (select count(distinct v.member_id) from (
       select tr.member_id from public.chat_topic_reads tr where tr.topic_id = t.id
       union all
       select s.member_id from public.chat_post_views s
         join public.chat_posts p on p.id = s.post_id where p.topic_id = t.id
       union all
       select l.member_id from public.chat_post_likes l
         join public.chat_posts p on p.id = l.post_id where p.topic_id = t.id
       union all
       select x.member_id from public.chat_post_reactions x
         join public.chat_posts p on p.id = x.target_id where p.topic_id = t.id
     ) v
     where v.member_id is distinct from t.author_id) as view_count,
    t.last_post_at > coalesce(
      (select r.last_read_at from public.chat_topic_reads r
        where r.topic_id = t.id and r.member_id = auth.uid()),
      '-infinity'::timestamptz
    ) as unread,
    (
      select coalesce(array_agg(s.author_id order by s.first_at), '{}'::uuid[])
      from (
        select p.author_id, min(p.created_at) as first_at
        from public.chat_posts p
        where p.topic_id = t.id and p.author_id is not null and p.removed_at is null
          and not (p.author_id = any (hidden.ids))
        group by p.author_id
        order by min(p.created_at)
        limit 4
      ) s
    ) as participant_ids
  from page t
  cross join hidden
  order by t.last_post_at desc, t.id desc;
$function$
;

CREATE OR REPLACE FUNCTION public.chat_topics_ranked(room text, max_rows integer DEFAULT 40, skip integer DEFAULT 0)
 RETURNS TABLE(id uuid, room_id text, title text, author_id uuid, created_at timestamp with time zone, last_post_at timestamp with time zone, reply_count integer, view_count bigint, unread boolean, participant_ids uuid[], score integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with hidden as (select private.my_hidden_member_ids() as ids),
  topics as materialized (
    select t.*,
      (select case when p.removed_at is null then p.id end
         from public.chat_posts p where p.topic_id = t.id
        order by p.created_at, p.id limit 1) as opening_id,
      private.chat_topic_rank(t.id, auth.uid()) as rank
    from public.chat_topics t
    cross join hidden
    where t.room_id = room
      -- Definer: the only thing between a member and a closed room.
      and public.chat_room_is_readable(room)
      and not coalesce(t.author_id = any (hidden.ids), false) and not (t.anonymous and t.id = any ((select private.my_hidden_anonymous_topic_ids())::uuid[]))
  ),
  page as materialized (
    select s.*, private.chat_post_score(s.opening_id) as score
    from topics s
    order by s.rank desc, s.last_post_at desc, s.id desc
    offset greatest(coalesce(skip, 0), 0)
    limit least(greatest(coalesce(max_rows, 40), 1), 200)
  )
  select
    t.id,
    t.room_id,
    t.title,
    t.author_id,
    t.created_at,
    t.last_post_at,
    t.reply_count,
    (select count(distinct v.member_id) from (
       select tr.member_id from public.chat_topic_reads tr where tr.topic_id = t.id
       union all
       select s.member_id from public.chat_post_views s
         join public.chat_posts p on p.id = s.post_id where p.topic_id = t.id
       union all
       select l.member_id from public.chat_post_likes l
         join public.chat_posts p on p.id = l.post_id where p.topic_id = t.id
       union all
       select x.member_id from public.chat_post_reactions x
         join public.chat_posts p on p.id = x.target_id where p.topic_id = t.id
     ) v
     where v.member_id is distinct from t.author_id) as view_count,
    t.last_post_at > coalesce(
      (select r.last_read_at from public.chat_topic_reads r
        where r.topic_id = t.id and r.member_id = auth.uid()),
      '-infinity'::timestamptz
    ) as unread,
    (
      select coalesce(array_agg(s.author_id order by s.first_at), '{}'::uuid[])
      from (
        select p.author_id, min(p.created_at) as first_at
        from public.chat_posts p
        where p.topic_id = t.id and p.author_id is not null and p.removed_at is null
          and not (p.author_id = any (hidden.ids))
        group by p.author_id
        order by min(p.created_at)
        limit 4
      ) s
    ) as participant_ids,
    t.score
  from page t
  cross join hidden
  order by t.rank desc, t.last_post_at desc, t.id desc;
$function$
;


-- Round 2 undo additions

create index if not exists chat_messages_thread_time_idx on public.chat_messages (thread_id, created_at);
drop index if exists public.chat_messages_thread_time_id_idx;
create index if not exists events_feed_id_idx on public.events (feed_id);
create or replace view public.chat_authors as  SELECT id,
    display_name,
    photo_path,
    photo_alt,
    avatar_color,
    level_range,
    exact_level,
    is_admin,
    show_in_browse AND status = 'active'::text AND NOT (EXISTS ( SELECT 1
           FROM member_blocks b
          WHERE b.blocker_id = (( SELECT auth.uid() AS uid)) AND b.blocked_id = m.id OR b.blocker_id = m.id AND b.blocked_id = (( SELECT auth.uid() AS uid)))) AS has_profile,
    username::text AS username,
    injury_type,
    condition_name,
    injury_stage(injury_date) AS injury_stage,
    injury_band(injury_date) AS injury_band
   FROM members m
  WHERE ( SELECT is_member() AS is_member);
create or replace view public.events_to_ask with (security_barrier = true) as  SELECT id,
    short_link,
    title,
    description,
    description_html,
    detail_summary,
    start_time,
    end_time,
    location,
    city,
    NULL::text AS url,
    NULL::text AS registration_url,
    event_format,
    organization_id,
    host_name,
    feed_id,
    series_id,
    photo_path,
    photo_alt,
    more_photos,
    timezone,
    all_day,
    state,
    audience,
    NULL::jsonb AS admin_override,
    NULL::jsonb AS feed_values,
    NULL::text AS meeting_url,
    postal_code,
    cancelled_at,
    open_to_asks,
        CASE
            WHEN event_format = 'in_person'::text THEN access_details
            ELSE NULL::text
        END AS access_details,
    location_precision,
    created_at,
    updated_at
   FROM events e
  WHERE open_to_asks AND (audience = ANY (ARRAY['people'::text, 'groups'::text])) AND ( SELECT is_member() AS is_member) AND NOT can_see_event(id) AND NOT (EXISTS ( SELECT 1
           FROM member_blocks x
          WHERE x.blocker_id = e.added_by AND x.blocked_id = auth.uid() OR x.blocker_id = auth.uid() AND x.blocked_id = e.added_by));
CREATE OR REPLACE FUNCTION public.home_topics_shown(p_show text DEFAULT 'all'::text, p_sort text DEFAULT 'ranking'::text, max_rows integer DEFAULT 40)
 RETURNS TABLE(topic_id uuid, ord integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with hidden as (select private.my_hidden_member_ids() as ids),
  candidates as materialized (
    select t.id, t.last_post_at, t.created_at, t.author_id, t.reply_count
    from public.chat_topics t
    join public.chat_rooms room on room.id = t.room_id
    cross join hidden
    where room.show_in_home and room.opened_at is not null
      -- Definer: the only thing between a member and a closed room.
      and public.chat_room_is_readable(t.room_id)
      and not coalesce(t.author_id = any (hidden.ids), false) and not (t.anonymous and t.id = any ((select private.my_hidden_anonymous_topic_ids())::uuid[]))
      and case p_show
        when 'mine' then t.author_id = auth.uid()
        when 'replied' then exists (
          select 1 from public.chat_posts p
           where p.topic_id = t.id and p.author_id = auth.uid() and p.removed_at is null
             and p.id <> (select f.id from public.chat_posts f where f.topic_id = t.id
                           order by f.created_at, f.id limit 1)
        )
        when 'orgs' then t.author_id is distinct from auth.uid() and exists (
          select 1 from public.organization_follows mine
            join public.organization_follows theirs
              on theirs.organization_id = mine.organization_id
           where mine.member_id = auth.uid() and theirs.member_id = t.author_id
        )
        else true
      end
    -- The newest three hundred by the order asked for; the default order is
    -- worked out among the three hundred last active, as the ranking does.
    order by case when p_sort = 'newest' then t.created_at else t.last_post_at end desc, t.id desc
    limit 300
  ),
  keyed as (
    select c.id,
      case p_sort
        when 'newest' then extract(epoch from c.created_at)
        when 'replies' then extract(epoch from c.last_post_at)
        when 'most_replies' then c.reply_count
        -- As a room's list counts a post's views (20261019000000): the
        -- members who read it, saw it, liked it or reacted, but its author.
        when 'views' then (
          select count(distinct v.member_id) from (
            select tr.member_id from public.chat_topic_reads tr where tr.topic_id = c.id
            union all
            select s.member_id from public.chat_post_views s
              join public.chat_posts p on p.id = s.post_id where p.topic_id = c.id
            union all
            select l.member_id from public.chat_post_likes l
              join public.chat_posts p on p.id = l.post_id where p.topic_id = c.id
            union all
            select x.member_id from public.chat_post_reactions x
              join public.chat_posts p on p.id = x.target_id where p.topic_id = c.id
          ) v
          where v.member_id is distinct from c.author_id
        )
        -- Upvotes on the post itself, not on the replies under it.
        when 'upvotes' then (
          select count(*) from public.chat_post_likes l
           where l.post_id = (select f.id from public.chat_posts f where f.topic_id = c.id
                               order by f.created_at, f.id limit 1)
        )
        -- The members who did something under it, each once: replied, voted
        -- either way or reacted, on the post or a reply. Not its author.
        when 'engaged' then (
          select count(distinct e.member_id) from (
            select p.author_id as member_id from public.chat_posts p
             where p.topic_id = c.id and p.removed_at is null
            union all
            select l.member_id from public.chat_post_likes l
              join public.chat_posts p on p.id = l.post_id where p.topic_id = c.id
            union all
            select d.member_id from public.chat_post_downvotes d
              join public.chat_posts p on p.id = d.post_id where p.topic_id = c.id
            union all
            select x.member_id from public.chat_post_reactions x
              join public.chat_posts p on p.id = x.target_id where p.topic_id = c.id
          ) e
          where e.member_id is not null and e.member_id is distinct from c.author_id
        )
        else private.chat_topic_rank(c.id, auth.uid())
      end::double precision as sort_key,
      c.last_post_at
    from candidates c
  )
  select k.id,
    (row_number() over (order by k.sort_key desc, k.last_post_at desc, k.id desc))::integer
  from keyed k
  order by k.sort_key desc, k.last_post_at desc, k.id desc
  limit least(greatest(coalesce(max_rows, 40), 1), 100);
$function$
;
CREATE OR REPLACE FUNCTION public.chat_unread_count()
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select count(*)::int
    from public.chat_thread_members mine
    join public.chat_threads t on t.id = mine.thread_id
   where mine.member_id = (select auth.uid())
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
$function$
;
CREATE OR REPLACE FUNCTION private.my_badge_counts_pass(p_rows integer, OUT chat_unread integer, OUT unseen integer, OUT unseen_outside_chat integer, OUT icon_kinds integer, OUT candidates integer, OUT shown_all integer, OUT shown_outside integer, OUT oldest timestamp with time zone, OUT oldest_outside timestamp with time zone)
 RETURNS record
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
CREATE OR REPLACE FUNCTION public.chat_my_threads()
 RETURNS TABLE(id uuid, kind text, name text, event_id uuid, created_at timestamp with time zone, last_message_at timestamp with time zone, member_count bigint, other_member_id uuid, last_body text, last_author_id uuid, last_at timestamp with time zone, last_removed boolean, unread boolean, photo_path text, last_notice text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
CREATE OR REPLACE FUNCTION public.chat_mark_posts_seen(post_ids uuid[])
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into public.chat_post_views (post_id, member_id)
  select p.id, auth.uid()
  from public.chat_posts p
  join public.chat_topics t on t.id = p.topic_id
  where p.id = any(post_ids[1:200])
    and p.removed_at is null
    and p.author_id is distinct from auth.uid()
    and public.is_active_member()
    and public.chat_room_is_readable(t.room_id)
  on conflict do nothing;
$function$
;
CREATE OR REPLACE FUNCTION public.chat_post_scores(post_ids uuid[])
 RETURNS TABLE(post_id uuid, score integer, my_vote smallint, boost integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
CREATE OR REPLACE FUNCTION public.map_peer_cities()
 RETURNS TABLE(city text, state text, latitude double precision, longitude double precision, member_ids uuid[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with placed as (
    select m.id, btrim(m.city) as city, m.state, at.latitude, at.longitude
    from public.members m
    join private.member_places at on at.member_id = m.id
    where m.show_on_map
      and (
        m.id in (select b.id from public.browse_members b)
        or (m.id = (select auth.uid()) and m.status = 'active')
      )
  )
  -- The spelling most members there use; a tie goes to the capitalized one.
  select mode() within group (order by p.city collate "C"),
    p.state, p.latitude, p.longitude,
    array_agg(p.id order by p.id)
  from placed p
  group by p.state, p.latitude, p.longitude;
$function$
;
