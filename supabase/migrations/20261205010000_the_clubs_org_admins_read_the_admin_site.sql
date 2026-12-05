-- ============================================================================
-- The SCI Club's org admins read the admin site
--
-- The owner, 2026-12-04: the club's own org admins (organization_representatives
-- of the organization that is_the_club) sign in to admin.thesciclub.com with
-- their email, to read it only. They get none of an administrator's powers:
-- not the app's Admin tab, not a single change on the admin site.
--
-- public.sees_admin_site() is an administrator, or an active member who is an
-- org admin of the club while it is not removed. The admin site's reads below
-- were gated on public.is_admin(); each is as before with that one check
-- swapped. Everything that changes something keeps public.is_admin().
--
-- A later migration that replaces one of these functions must keep
-- public.sees_admin_site(), or the club's org admins lose that page.
-- ============================================================================

create or replace function public.sees_admin_site()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin()
      or exists (
        select 1
          from public.organization_representatives r
          join public.organizations o
            on o.id = r.organization_id and o.is_the_club and o.removed_at is null
          join public.members m
            on m.id = r.member_id and m.status = 'active'
         where r.member_id = auth.uid()
      );
$$;

comment on function public.sees_admin_site() is
  'An administrator, or an org admin of The SCI Club: may read the admin site. Changes stay is_admin(). See 20261205010000.';

revoke all on function public.sees_admin_site() from public, anon;
grant execute on function public.sees_admin_site() to authenticated;

-- What the site lets the caller do: 'change' (an administrator), 'read' (an org admin of
-- the club), or null (send them away).
create or replace function public.admin_site_access()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when public.is_admin() then 'change'
           when public.sees_admin_site() then 'read'
         end;
$$;

comment on function public.admin_site_access() is
  'change (administrator), read (org admin of The SCI Club) or null: what the admin site lets the caller do. See 20261205010000.';

revoke all on function public.admin_site_access() from public, anon;
grant execute on function public.admin_site_access() to authenticated;

-- The two tables and the pictures the site reads directly.
create policy "the club's org admins read renewals"
  on public.renewals for select to authenticated
  using (public.sees_admin_site());

create policy "the club's org admins read sign-in secret dates"
  on public.sign_in_secrets for select to authenticated
  using (public.sees_admin_site());

create policy "the club's org admins read the change log's comment pictures"
  on storage.objects for select to authenticated
  using (bucket_id = 'change-comments' and public.sees_admin_site());

-- The admin site's reads, as they were, with public.is_admin() swapped.

create or replace function public.admin_app_errors(p_days integer DEFAULT 7)
 RETURNS TABLE(kind text, message text, source text, times bigint, screens text[], releases text[], devices text[], app_versions text[], first_at timestamp with time zone, last_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read the app''s errors.' using errcode = '42501';
  end if;
  return query
    select e.kind, e.message, e.source, count(*),
           (array_agg(distinct e.screen) filter (where e.screen is not null))[1:5],
           (array_agg(distinct e.release) filter (where e.release is not null))[1:5],
           array_agg(distinct e.device) filter (where e.device is not null),
           (array_agg(distinct e.app_version) filter (where e.app_version is not null))[1:5],
           min(e.at), max(e.at)
      from public.app_errors e
     where e.at > now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 90))
     group by e.kind, e.message, e.source
     order by max(e.at) desc
     limit 100;
end;
$function$
;

create or replace function public.admin_app_feedback()
 RETURNS TABLE(topic_id uuid, room_id text, title text, created_at timestamp with time zone, last_post_at timestamp with time zone, reply_count integer, author_id uuid, author_name text, body text, attachments text[], last_by_admin boolean, status text, priority text, fix_key text, fix_title text, resolved_at timestamp with time zone, resolved_by_name text, web_told_at timestamp with time zone, app_told_at timestamp with time zone, app_version text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only an administrator can read app feedback.' using errcode = '42501';
  end if;
  return query
    select t.id, t.room_id, t.title, t.created_at, t.last_post_at, t.reply_count,
           case when t.anonymous then null else t.author_id end,
           case when t.anonymous then null else m.display_name end,
           first_post.body, first_post.attachments,
           coalesce(last_post.by_admin, false),
           coalesce(f.status, 'new'), f.priority, f.fix_key, f.fix_title, f.resolved_at,
           resolver.display_name, f.web_told_at, f.app_told_at, f.app_version
      from public.chat_topics t
      left join public.members m on m.id = t.author_id
      left join public.app_feedback_triage f on f.topic_id = t.id
      left join public.members resolver on resolver.id = f.resolved_by
      left join lateral (
        select p.body, p.attachments from public.chat_posts p
         where p.topic_id = t.id order by p.created_at, p.id limit 1
      ) first_post on true
      left join lateral (
        -- The last word: an administrator's, or still the member's.
        select coalesce(a.is_admin, false) as by_admin from public.chat_posts p
          left join public.members a on a.id = p.author_id
         where p.topic_id = t.id and p.removed_at is null
         order by p.created_at desc, p.id desc limit 1
      ) last_post on true
     where t.room_id in (select private.app_feedback_room_ids())
     order by t.created_at desc;
end;
$function$
;

create or replace function public.admin_app_feedback_posts(p_topic uuid)
 RETURNS TABLE(post_id uuid, created_at timestamp with time zone, author_id uuid, author_name text, by_admin boolean, body text, attachments text[], removed boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only an administrator can read app feedback.' using errcode = '42501';
  end if;
  return query
    select p.id, p.created_at,
           case when p.anonymous then null else p.author_id end,
           case when p.anonymous then null else m.display_name end,
           coalesce(m.is_admin, false) and not p.anonymous,
           case when p.removed_at is null then p.body else '' end,
           case when p.removed_at is null then p.attachments else '{}'::text[] end,
           p.removed_at is not null
      from public.chat_posts p
      join public.chat_topics t on t.id = p.topic_id
      left join public.members m on m.id = p.author_id
     where p.topic_id = p_topic
       and t.room_id in (select private.app_feedback_room_ids())
     order by p.created_at, p.id;
end;
$function$
;

create or replace function public.admin_apple_notices()
 RETURNS TABLE(kind text, received_at timestamp with time zone, member_id uuid, display_name text, how_many integer, detail text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only an administrator can do that.' using errcode = '42501';
  end if;
  return query
  select 'revoke-abandoned'::text, max(r.last_tried_at), null::uuid, null::text,
         count(*)::integer, (array_agg(r.last_error order by r.last_tried_at desc nulls last))[1]
    from private.apple_revocations r
   where r.attempts >= 7
  having count(*) > 0;
  return query
  select n.kind, n.received_at, n.member_id, m.display_name, null::integer, null::text
    from public.apple_account_notices n
    join public.members m on m.id = n.member_id
   order by n.received_at desc
   limit 50;
end;
$function$
;

create or replace function public.admin_change_loads()
 RETURNS SETOF change_loads
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read the change log.' using errcode = '42501';
  end if;
  return query select * from public.change_loads;
end;
$function$
;

create or replace function public.admin_change_log_comments()
 RETURNS TABLE(id uuid, change_key text, author text, mine boolean, body text, created_at timestamp with time zone, photos text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read the change log''s comments.' using errcode = '42501';
  end if;

  return query
    select c.id, c.change_key, m.display_name::text,
           c.author_id is not distinct from (select auth.uid()), c.body, c.created_at, c.photos
      from public.change_log_comments c
      left join public.members m on m.id = c.author_id
     order by c.created_at, c.id;
end;
$function$
;

create or replace function public.admin_change_log_ready()
 RETURNS TABLE(change_key text, marked_by text, marked_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators see the change log''s ticks.' using errcode = '42501';
  end if;

  return query
    select r.change_key, m.display_name::text, r.marked_at
      from public.change_log_ready r
      left join public.members m on m.id = r.marked_by
     order by r.marked_at desc;
end;
$function$
;

create or replace function public.admin_change_log_resolved()
 RETURNS TABLE(change_key text, resolved_by text, resolved_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators see which comments are resolved.' using errcode = '42501';
  end if;

  return query
    select r.change_key, m.display_name::text, r.resolved_at
      from public.change_log_resolved r
      left join public.members m on m.id = r.resolved_by
     order by r.resolved_at desc;
end;
$function$
;

create or replace function public.admin_club_comeback(period text DEFAULT 'all'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  zone constant text := 'America/Los_Angeles';
  first_month date := (date_trunc('month', now() at time zone zone) - interval '5 months')::date;
  span interval;
  since timestamptz;
  until timestamptz;
  result jsonb;
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;

  span := case period
    when '24h' then interval '1 day' when 'prev24h' then interval '1 day'
    when '7d' then interval '7 days' when 'prev7d' then interval '7 days'
    when '30d' then interval '30 days' when 'prev30d' then interval '30 days'
    when 'all' then null
  end;
  if period is null or (span is null and period <> 'all') then
    raise exception 'Unknown period: %', period using errcode = '22023';
  end if;
  until := case when period like 'prev%' then now() - span else now() end;
  since := coalesce(until - span, '-infinity'::timestamptz);

  with
  activity as (
    select s.user_id as who, s.at, false as wrote from public.sign_ins s
    union all
    select v.member_id, v.seen_at, false from public.chat_post_views v
    union all
    select e.member_id, e.first_at, false from public.event_member_views e
    union all
    select e.member_id, e.last_at, false from public.event_member_views e
    union all
    select t.author_id, t.created_at, true from public.chat_topics t
    union all
    select p.author_id, p.created_at, true from public.chat_posts p
    union all
    select c.author_id, c.created_at, true from public.chat_messages c
    union all
    select r.member_id, r.created_at, true from public.event_rsvps r
    union all
    select k.member_id, k.checked_in_at, true from public.event_check_ins k
  ),
  -- How long after joining each thing happened, never before it.
  after_joining as (
    select m.id as who, m.created_at as joined, a.at - m.created_at as after, a.wrote
      from public.members m
      join activity a on a.who = m.id
     where a.at >= m.created_at
  ),
  member_weeks as (
    select distinct who, floor(extract(epoch from after) / 604800)::int as week
      from after_joining
  ),
  cohort as (
    select u.id,
           m.created_at as joined,
           m.id is not null as member,
           exists (
             select 1 from after_joining a
              where a.who = u.id and a.after >= interval '1 day' and a.after < interval '7 days'
           ) as came_back,
           exists (
             select 1 from after_joining a
              where a.who = u.id and a.after >= interval '7 days' and a.after < interval '28 days'
           ) as stayed,
           exists (
             select 1 from after_joining a
              where a.who = u.id and a.wrote and a.after < interval '7 days'
           ) as joined_in
      from auth.users u
      left join public.members m on m.id = u.id
     where u.created_at >= since and u.created_at < until
  ),
  week_old as (
    select * from cohort where member and joined <= now() - interval '7 days'
  ),
  months as (
    select (date_trunc('month', m.created_at at time zone zone))::date as month, m.id, m.created_at
      from public.members m
     where m.created_at at time zone zone >= first_month
  )
  select jsonb_build_object(
    'asOf', now(),
    'period', period,
    'funnel', jsonb_build_object(
      'accounts', (select count(*) from cohort),
      'reachedHome', (select count(*) from cohort where member),
      'weekOld', (select count(*) from week_old),
      'cameBack', (select count(*) from week_old where came_back),
      'joinedIn', (select count(*) from week_old where joined_in),
      'monthOld', (
        select count(*) from week_old where came_back and joined <= now() - interval '28 days'
      ),
      'stayed', (
        select count(*) from week_old
         where came_back and stayed and joined <= now() - interval '28 days'
      )
    ),
    'retention', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'month', g.month,
               'joined', (select count(*) from months x where x.month = g.month),
               'weeks', (
                 select jsonb_agg(jsonb_build_object(
                          'week', n,
                          'of', (
                            select count(*) from months x
                             where x.month = g.month
                               and x.created_at + (n + 1) * interval '7 days' <= now()
                          ),
                          'active', (
                            select count(*) from months x
                             where x.month = g.month
                               and x.created_at + (n + 1) * interval '7 days' <= now()
                               and exists (
                                 select 1 from member_weeks w where w.who = x.id and w.week = n
                               )
                          )
                        ) order by n)
                   from unnest(array[1, 2, 4, 8, 12]) n
               )
             ) order by g.month desc), '[]'::jsonb)
        from (
          select generate_series(first_month, date_trunc('month', now() at time zone zone)::date,
                                 interval '1 month')::date as month
        ) g
    )
  ) into result;

  return result;
end;
$function$
;

create or replace function public.admin_club_lifecycle()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  zone constant text := 'America/Los_Angeles';
  this_week date := date_trunc('week', now() at time zone zone)::date;
  first_week date := this_week - 8 * 7;
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;

  return (
    with
    people as (
      select m.id, (m.created_at at time zone zone)::date as joined
        from public.members m where m.type <> 'organization'
    ),
    active as (
      select distinct a.who, date_trunc('week', a.at at time zone zone)::date as week
        from public.experiment_activity() a
        join people p on p.id = a.who
       where a.at >= (first_week::timestamp at time zone zone)
    ),
    weeks as (
      select w::date as week from generate_series(first_week + 7, this_week, interval '1 week') w
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'week', w.week,
             'new', (select count(*) from people p where p.joined >= w.week and p.joined < w.week + 7),
             'returning', (
               select count(*) from active a
                 join people p on p.id = a.who and p.joined < w.week
                where a.week = w.week
                  and exists (select 1 from active b where b.who = a.who and b.week = w.week - 7)),
             'back', (
               select count(*) from active a
                 join people p on p.id = a.who and p.joined < w.week
                where a.week = w.week
                  and not exists (select 1 from active b where b.who = a.who and b.week = w.week - 7)),
             'quiet', (
               select count(*) from active b
                where b.week = w.week - 7
                  and not exists (select 1 from active a where a.who = b.who and a.week = w.week))
           ) order by w.week), '[]'::jsonb)
      from weeks w
  );
end;
$function$
;

create or replace function public.admin_club_stats(period text DEFAULT 'all'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  zone constant text := 'America/Los_Angeles';
  this_week date := date_trunc('week', now() at time zone zone)::date;
  first_week date := this_week - 7 * 7;
  span interval;
  since timestamptz;
  until timestamptz;
  result jsonb;
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;

  span := case period
    when '24h' then interval '1 day' when 'prev24h' then interval '1 day'
    when '7d' then interval '7 days' when 'prev7d' then interval '7 days'
    when '30d' then interval '30 days' when 'prev30d' then interval '30 days'
    when 'all' then null
  end;
  if period is null or (span is null and period <> 'all') then
    raise exception 'Unknown period: %', period using errcode = '22023';
  end if;
  -- All time runs from the beginning, which no row predates.
  until := case when period like 'prev%' then now() - span else now() end;
  since := coalesce(until - span, '-infinity'::timestamptz);

  with
  current_members as (
    select m.id, m.created_at
      from public.members m
     where m.status = 'active'
  ),
  last_used as (
    -- refreshed_at is a timestamp without a zone, in UTC.
    select s.user_id,
           max(greatest(s.created_at, s.updated_at, s.refreshed_at at time zone 'UTC')) as at
      from auth.sessions s
      join current_members m on m.id = s.user_id
     group by s.user_id
  ),
  -- The opening post of each topic is the question, not a reply.
  posts as (
    select p.author_id, p.created_at,
           row_number() over (partition by p.topic_id order by p.created_at, p.id) = 1 as opening
      from public.chat_posts p
  ),
  activity as (
    select 'question' as kind, t.author_id as who, t.created_at as at from public.chat_topics t
    union all
    select 'reply', p.author_id, p.created_at from posts p where not p.opening
    union all
    select 'message', c.author_id, c.created_at from public.chat_messages c
    union all
    select 'rsvp', r.member_id, r.created_at from public.event_rsvps r
  ),
  in_period as (
    select * from activity a where a.at >= since and a.at < until
  ),
  weekly as (
    select date_trunc('week', a.at at time zone zone)::date as week,
           count(*) filter (where a.kind = 'question') as questions,
           count(*) filter (where a.kind = 'reply') as replies,
           count(*) filter (where a.kind = 'message') as messages,
           count(*) filter (where a.kind = 'rsvp') as rsvps,
           count(distinct a.who) as people
      from activity a
     where a.at at time zone zone >= first_week
     group by 1
  ),
  joined as (
    select date_trunc('week', m.created_at at time zone zone)::date as week, count(*) as joined
      from public.members m
     where m.created_at at time zone zone >= first_week
     group by 1
  ),
  weeks as (
    select w::date as week from generate_series(first_week, this_week, interval '1 week') w
  ),
  cohort as (
    select u.id,
           u.last_sign_in_at is not null as signed_in,
           m.id is not null as member,
           m.username is not null as username,
           m.birth_date is not null as birthday,
           (m.injury_type is not null or m.exact_level is not null
             or m.level_range <> 'Not sure yet') as injury,
           (m.city is not null or m.state is not null) as location,
           m.phone is not null as phone,
           m.photo_path is not null as photo,
           exists (
             select 1 from public.push_subscriptions p
               join current_members c on c.id = p.member_id
              where p.member_id = u.id
           ) as notifications
      from auth.users u
      left join public.members m on m.id = u.id
     where u.created_at >= since and u.created_at < until
  )
  select jsonb_build_object(
    'asOf', now(),
    'period', period,
    'members', (select count(*) from current_members),
    'joined', (
      select count(*) from public.members m where m.created_at >= since and m.created_at < until
    ),
    'opened', case
      when period like 'prev%' then null
      when period = 'all' then (
        select count(*) from current_members m
          join auth.users u on u.id = m.id
         where u.last_sign_in_at is not null
      )
      else (select count(*) from last_used where at >= since)
    end,
    'accounts', (select count(*) from cohort),
    'signedIn', (select count(*) from cohort where signed_in),
    'reachedHome', (select count(*) from cohort where member),
    'notificationsOn', (select count(*) from cohort where notifications),
    'steps', (
      select jsonb_object_agg(o.step, (
               select count(*) from public.onboarding_steps r
                 join cohort c on c.id = r.user_id
                where r.step = o.step))
        from unnest(array['agree', 'name', 'username', 'birthday', 'injury', 'city', 'phone', 'photo']) o(step)
    ),
    'stepsSince', (select min(r.reached_at) from public.onboarding_steps r),
    'profile', (
      select jsonb_build_object(
        'username', count(*) filter (where username),
        'birthday', count(*) filter (where birthday),
        'injury', count(*) filter (where injury),
        'location', count(*) filter (where location),
        'phone', count(*) filter (where phone),
        'photo', count(*) filter (where photo),
        'notifications', count(*) filter (where notifications)
      ) from cohort where member
    ),
    'questions', (select count(*) from in_period where kind = 'question'),
    'replies', (select count(*) from in_period where kind = 'reply'),
    'messages', (select count(*) from in_period where kind = 'message'),
    'rsvps', (select count(*) from in_period where kind = 'rsvp'),
    'active', (select count(distinct who) from in_period),
    'weeks', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'week', w.week,
               'joined', coalesce(j.joined, 0),
               'questions', coalesce(a.questions, 0),
               'replies', coalesce(a.replies, 0),
               'messages', coalesce(a.messages, 0),
               'rsvps', coalesce(a.rsvps, 0),
               'people', coalesce(a.people, 0)
             ) order by w.week), '[]'::jsonb)
        from weeks w
        left join weekly a on a.week = w.week
        left join joined j on j.week = w.week
    )
  ) into result;

  return result;
end;
$function$
;

create or replace function public.admin_cohort_choices()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'organizations', coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) order by o.name)
        from public.organizations o
       where exists (select 1 from public.organization_members x
                      where x.organization_id = o.id and x.left_at is null)
    ), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'start', e.start_time)
                       order by e.start_time desc)
        from (select e.* from public.events e
               where exists (select 1 from public.event_check_ins k where k.event_id = e.id)
               order by e.start_time desc limit 60) e
    ), '[]'::jsonb)
  );
end;
$function$
;

create or replace function public.admin_cohorts_compare()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'everybody', public.cohort_numbers(null),
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'name', c.name, 'kind', c.kind,
               'numbers', public.cohort_numbers(c.id)
             ) order by c.created_at)
        from public.admin_cohorts c
    ), '[]'::jsonb)
  );
end;
$function$
;

create or replace function public.admin_deliveries(p_days integer DEFAULT 7, p_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 90));
  wanted text := case when nullif(trim(p_email), '') is null then null
                      else encode(sha256(convert_to(lower(trim(p_email)), 'UTF8')), 'hex') end;
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read what was sent.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'by_outcome', coalesce((
      select jsonb_agg(jsonb_build_object('channel', d.channel, 'kind', d.kind,
                                          'outcome', d.outcome, 'count', d.n)
                       order by d.channel, d.n desc)
        from (select l.channel, l.kind, l.outcome, count(*) as n
                from public.delivery_log l where l.at > since
               group by 1, 2, 3) d), '[]'),
    'by_device', coalesce((
      select jsonb_agg(jsonb_build_object('device', d.device, 'outcome', d.outcome, 'count', d.n)
                       order by d.n desc)
        from (select l.device, l.outcome, count(*) as n
                from public.delivery_log l where l.at > since and l.channel = 'push'
               group by 1, 2) d), '[]'),
    'latest', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'at', l.at, 'channel', l.channel,
                                          'kind', l.kind, 'outcome', l.outcome,
                                          'reason', l.reason, 'service', l.service,
                                          'device', l.device, 'release', l.release,
                                          'app_version', l.app_version,
                                          'readable', l.message_id is not null)
                       order by l.at desc)
        from (select * from (
                -- An email once, as it last stood (sent, then delivered or bounced).
                select distinct on (coalesce(l.message_id, l.id::text)) l.*
                  from public.delivery_log l
                 where l.at > since and l.channel = 'email'
                   and (wanted is null or l.address_hash = wanted)
                 order by coalesce(l.message_id, l.id::text), l.at desc, l.id desc) e
              union all
              -- A push only when it did not arrive, and never when one address is asked about.
              select * from public.delivery_log l
               where l.at > since and l.channel = 'push' and wanted is null
                 and l.outcome not in ('sent', 'delivered')
              order by at desc limit 60) l), '[]')
  );
end;
$function$
;

create or replace function public.admin_digest_preview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return public.admin_digest_numbers() || jsonb_build_object(
    'optedOut', exists (select 1 from public.admin_digest_optouts o where o.member_id = auth.uid()));
end;
$function$
;

create or replace function public.admin_email_clicks(p_days integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  result jsonb;
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read what was sent.' using errcode = '42501';
  end if;

  with s as (
    select e.code, e.kind from public.email_sends e
     where e.sent_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 90)))
  ),
  per_send as (
    select s.code, s.kind,
           count(k.id) as clicks,
           count(k.id) filter (where k.member_id is null) as guest_clicks,
           (select coalesce(array_agg(distinct o), '{}')
              from public.email_clicks k2,
                   unnest(private.email_click_led_to(k2.member_id, k2.at)) o
             where k2.code = s.code and k2.member_id is not null) as led_to
      from s
      left join public.email_clicks k on k.code = s.code
     group by s.code, s.kind
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', g.kind,
           'sent', g.sent,
           'clicked', g.clicked,
           'clicks', g.clicks,
           'guestClicks', g.guest_clicks,
           'joined', g.joined,
           'active', g.active,
           'notifications', g.notifications,
           'install', g.install
         ) order by g.sent desc), '[]'::jsonb)
    into result
    from (
      select p.kind,
             count(*) as sent,
             count(*) filter (where p.clicks > 0) as clicked,
             sum(p.clicks) as clicks,
             sum(p.guest_clicks) as guest_clicks,
             count(*) filter (where 'joined' = any (p.led_to)) as joined,
             count(*) filter (where 'active' = any (p.led_to)) as active,
             count(*) filter (where 'notifications' = any (p.led_to)) as notifications,
             count(*) filter (where 'install' = any (p.led_to)) as install
        from per_send p
       group by p.kind
    ) g;
  return result;
end;
$function$
;

create or replace function public.admin_experiment_plan(p_goal text, p_audience text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  span constant interval := interval '26 weeks';
  win interval := public.experiment_window(p_goal);
  this_week timestamptz := date_trunc('week', now() at time zone 'America/Los_Angeles')
                           at time zone 'America/Los_Angeles';
  people integer;
  reached integer;
  weekly numeric;
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  if public.experiment_window(p_goal) is null
     or p_goal not in ('reached_home', 'active_next_day', 'came_back_week', 'posted_week',
                       'rsvp_month', 'checked_in_month') then
    raise exception 'Unknown goal: %', p_goal using errcode = '22023';
  end if;

  if p_goal = 'reached_home' then
    select count(*), count(*) filter (where public.experiment_reached(p_goal, u.id, u.created_at))
      into people, reached
      from auth.users u
     where u.created_at >= now() - span and u.created_at + win <= now();
  else
    select count(*), count(*) filter (where public.experiment_reached(p_goal, m.id, m.created_at))
      into people, reached
      from public.members m
     where m.created_at >= now() - span and m.created_at + win <= now();
  end if;

  if p_audience = 'new' then
    select count(*) / 8.0 into weekly
      from auth.users u
     where u.created_at >= this_week - interval '8 weeks' and u.created_at < this_week;
  else
    select coalesce(avg(n), 0) into weekly
      from (
        select date_trunc('week', a.at at time zone 'America/Los_Angeles') as week,
               count(distinct a.who) as n
          from public.experiment_activity() a
         where a.at >= this_week - interval '8 weeks' and a.at < this_week
         group by 1
      ) w;
  end if;

  return jsonb_build_object(
    'goal', p_goal,
    'audience', p_audience,
    'people', people,
    'reached', reached,
    'weekly', round(weekly, 1)
  );
end;
$function$
;

create or replace function public.admin_experiments()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  result jsonb;
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id,
           'switch', e.switch,
           'name', e.name,
           'goal', e.goal,
           'audience', e.audience,
           'split', e.split,
           'status', e.status,
           'winner', e.winner,
           'startedAt', e.started_at,
           'endedAt', e.ended_at,
           'variants', (
             select jsonb_agg(jsonb_build_object(
                      'variant', v.variant,
                      'exposed', (
                        select count(*) from public.experiment_exposures x
                         where x.experiment_id = e.id and x.variant = v.variant),
                      'finished', (
                        select count(*) from public.experiment_exposures x
                         where x.experiment_id = e.id and x.variant = v.variant
                           and x.first_seen_at + public.experiment_window(e.goal) <= now()),
                      'reached', (
                        select count(*) from public.experiment_exposures x
                         where x.experiment_id = e.id and x.variant = v.variant
                           and x.first_seen_at + public.experiment_window(e.goal) <= now()
                           and public.experiment_reached(e.goal, x.user_id, x.first_seen_at))
                    ) order by v.variant)
               from (values ('a'), ('b')) v(variant)
           )
         ) order by e.status = 'ended', e.started_at desc), '[]'::jsonb)
    into result
    from public.experiments e;
  return result;
end;
$function$
;

create or replace function public.admin_flags()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'key', f.key, 'state', f.state, 'percent', f.percent, 'updatedAt', f.updated_at,
             'updatedBy', (select m.display_name from public.members m where m.id = f.updated_by)
           ) order by f.key)
      from public.feature_flags f
  ), '[]'::jsonb);
end;
$function$
;

create or replace function public.admin_invite_log(p_limit integer DEFAULT 300)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  cap integer := least(greatest(coalesce(p_limit, 300), 1), 1000);
  result jsonb;
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;

  with
  emails as (
    select i.sent_at as at, jsonb_build_object(
             'kind', 'email',
             'id', i.id,
             'at', i.sent_at,
             'email', lower(i.email::text),
             'name', i.invitee_name,
             'status', i.status,
             'sentBy', case when inviter.id is null then null
                         else jsonb_build_object('id', inviter.id, 'name', inviter.display_name) end,
             'organization', org.name,
             'event', case when e.id is null then null
                        else jsonb_build_object('id', e.id, 'title', e.title) end,
             'openedAt', i.opened_at,
             'linkOpenedAt', i.link_opened_at,
             'accountAt', i.claimed_at,
             'member', case when joined.id is null then null
                         else jsonb_build_object('id', joined.id, 'name', joined.display_name,
                                                 'joinedAt', joined.created_at) end
           ) as item
      from public.invites i
      left join public.organizations org on org.id = i.invited_by_organization_id
      left join public.members inviter on inviter.id = i.invited_by_member_id
      left join public.members joined on joined.id = i.claimed_by
      left join public.events e on e.id = i.event_id
     where i.sent_at is not null
       and i.email is not null
     order by i.sent_at desc, i.id desc
     limit cap
  ),
  codes as (
    select q.created_at as at, jsonb_build_object(
             'kind', 'code',
             'id', q.id,
             'at', q.created_at,
             'madeBy', case when mk.id is null then null
                         else jsonb_build_object('id', mk.id, 'name', mk.display_name) end,
             'madeAs', case when q.made_to_share then 'share' else q.made_as end,
             'organization', qo.name,
             'event', q.event_name,
             'post', (select jsonb_build_object('id', t.id, 'roomId', t.room_id, 'title', t.title)
                        from public.chat_topics t where t.id = q.topic_id),
             'expiresAt', q.expires_at,
             'turnedOffAt', q.turned_off_at,
             'joined', coalesce((
               select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.display_name,
                                                   'joinedAt', m.created_at)
                                order by m.created_at, m.id)
                 from public.invites ci
                 join public.members m on m.invite_id = ci.id
                where ci.qr_code_id = q.id
             ), '[]'::jsonb)
           ) as item
      from public.qr_codes q
      left join public.members mk on mk.id = q.admin_id
      left join public.organizations qo on qo.id = q.organization_id
     order by q.created_at desc, q.id desc
     limit cap
  )
  select coalesce(jsonb_agg(x.item order by x.at desc), '[]'::jsonb) into result
    from (select at, item from emails union all select at, item from codes) x;

  return result;
end;
$function$
;

create or replace function public.admin_invite_tracking(p_limit integer DEFAULT 500)
 RETURNS TABLE(id uuid, email text, name text, status text, note text, inviter_name text, event_id uuid, event_title text, event_start timestamp with time zone, created_at timestamp with time zone, sent_at timestamp with time zone, opened_at timestamp with time zone, link_opened_at timestamp with time zone, rsvp text, joined_at timestamp with time zone, member_name text, started_at timestamp with time zone, member_joined_at timestamp with time zone, reached_step text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return query
  select i.id,
         lower(i.email::text),
         coalesce(joined.display_name, i.invitee_name),
         i.status,
         i.note,
         coalesce(org.name, inviter.display_name),
         null::uuid,
         null::text,
         null::timestamptz,
         i.created_at,
         i.sent_at,
         i.opened_at,
         i.link_opened_at,
         null::text,
         i.claimed_at,
         joined.display_name,
         i.claimed_at,
         joined.created_at,
         -- How far onboarding got, while there is no member yet.
         case when joined.id is null and i.claimed_by is not null then
           (select s.step from public.onboarding_steps s
             where s.user_id = i.claimed_by
             order by s.reached_at desc limit 1)
         end
    from public.invites i
    left join public.organizations org on org.id = i.invited_by_organization_id
    left join public.members inviter on inviter.id = i.invited_by_member_id
    left join public.members joined on joined.id = i.claimed_by
   where i.sent_at is not null
     and i.email is not null
     and i.status <> 'revoked'
     and i.event_id is null
   order by i.created_at desc, i.id desc
   limit least(greatest(coalesce(p_limit, 500), 1), 1000);
end;
$function$
;

create or replace function public.admin_member_devices()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  result jsonb;
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;

  with
  latest as (
    select distinct on (c.member_id, c.surface, c.os, c.browser) c.*
      from public.member_device_checks c
     order by c.member_id, c.surface, c.os, c.browser, c.seen_at desc
  ),
  devices as (
    select l.member_id,
           jsonb_agg(jsonb_build_object(
             'surface', l.surface,
             'browser', l.browser,
             'browserVersion', l.browser_version,
             'os', l.os,
             'screenWidth', l.screen_width,
             'screenHeight', l.screen_height,
             'pixelRatio', l.pixel_ratio,
             'colorScheme', l.color_scheme,
             'notifications', l.notifications,
             'seenAt', l.seen_at
           ) order by l.seen_at desc) as devices
      from latest l
     group by l.member_id
  ),
  notified as (
    select p.member_id, count(*) as devices
      from public.push_subscriptions p
     group by p.member_id
  )
  select jsonb_build_object(
    'asOf', now(),
    'recordedSince', (select min(c.seen_at) from public.member_device_checks c),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', m.id,
               'name', m.display_name,
               'username', m.username::text,
               'notifiedDevices', coalesce(n.devices, 0),
               'devices', coalesce(d.devices, '[]'::jsonb)
             ) order by m.display_name)
        from public.members m
        left join devices d on d.member_id = m.id
        left join notified n on n.member_id = m.id
       where m.status = 'active'
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$function$
;

create or replace function public.admin_member_states()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('state', t.state, 'members', t.n) order by t.n desc, t.state)
      from (select m.state, count(*) as n from public.members m
             where m.status = 'active' and m.type <> 'organization' and m.state is not null
             group by m.state) t
  ), '[]'::jsonb);
end;
$function$
;

create or replace function public.admin_page_speed(days integer DEFAULT 7)
 RETURNS TABLE(kind text, screen text, metric text, samples bigint, visits bigint, p50_ms integer, p90_ms integer, max_ms integer, failed bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators see page speed.' using errcode = '42501';
  end if;

  return query
    select s.kind,
           case when s.kind = 'load' then s.screen else '' end,
           s.metric,
           count(*),
           count(distinct s.visit),
           (percentile_cont(0.5) within group (order by s.ms))::integer,
           (percentile_cont(0.9) within group (order by s.ms))::integer,
           max(s.ms),
           count(*) filter (where not s.ok)
      from public.page_speed_samples s
     where s.created_at > now() - make_interval(days => least(greatest(coalesce(days, 7), 1), 30))
     group by 1, 2, 3
     order by 1, 7 desc;
end;
$function$
;

create or replace function public.admin_page_speed_by_platform(days integer DEFAULT 30)
 RETURNS TABLE(platform text, release text, metric text, samples bigint, p50_ms integer, p90_ms integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators see page speed.' using errcode = '42501';
  end if;

  return query
    select coalesce(s.platform, 'unknown'), s.release, s.metric, count(*),
           (percentile_cont(0.5) within group (order by s.ms))::integer,
           (percentile_cont(0.9) within group (order by s.ms))::integer
      from public.page_speed_samples s
     where s.created_at > now() - make_interval(days => least(greatest(coalesce(days, 30), 1), 30))
       and s.release ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$'
       and s.kind = 'load' and s.ok
       and s.metric in ('first-paint', 'cards-after-tap')
     group by 1, s.release, s.metric
     order by 1, s.release desc, s.metric;
end;
$function$
;

create or replace function public.admin_page_speed_by_release(days integer DEFAULT 7)
 RETURNS TABLE(release text, first_seen timestamp with time zone, visits bigint, opening_p50_ms integer, opening_p90_ms integer, cards_p50_ms integer, cards_p90_ms integer, requests bigint, request_p50_ms integer, request_p90_ms integer, failed bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators see page speed.' using errcode = '42501';
  end if;

  return query
    select s.release,
           min(s.created_at),
           count(distinct s.visit),
           (percentile_cont(0.5) within group (order by s.ms) filter (where s.metric = 'first-paint'))::integer,
           (percentile_cont(0.9) within group (order by s.ms) filter (where s.metric = 'first-paint'))::integer,
           (percentile_cont(0.5) within group (order by s.ms) filter (where s.metric = 'cards-after-tap'))::integer,
           (percentile_cont(0.9) within group (order by s.ms) filter (where s.metric = 'cards-after-tap'))::integer,
           count(*) filter (where s.kind = 'request'),
           (percentile_cont(0.5) within group (order by s.ms) filter (where s.kind = 'request'))::integer,
           (percentile_cont(0.9) within group (order by s.ms) filter (where s.kind = 'request'))::integer,
           count(*) filter (where s.kind = 'request' and not s.ok)
      from public.page_speed_samples s
     where s.release is not null
       and s.created_at > now() - make_interval(days => least(greatest(coalesce(days, 7), 1), 30))
     group by s.release
     order by s.release desc;
end;
$function$
;

create or replace function public.admin_page_speed_failures(days integer DEFAULT 7)
 RETURNS TABLE(metric text, failure text, failed bigint, visits bigint, last_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators see page speed.' using errcode = '42501';
  end if;
  return query
    select s.metric, coalesce(s.failure, 'not recorded'), count(*), count(distinct s.visit),
           max(s.created_at)
      from public.page_speed_samples s
     where s.kind = 'request' and not s.ok
       and s.created_at > now() - make_interval(days => least(greatest(coalesce(days, 7), 1), 30))
     group by 1, 2
     order by 3 desc
     limit 30;
end;
$function$
;

create or replace function public.admin_page_speed_trend(days integer DEFAULT 7, timing text DEFAULT 'first-paint'::text)
 RETURNS TABLE(bucket timestamp with time zone, loads bigint, p50_ms integer, p90_ms integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  span integer := least(greatest(coalesce(days, 7), 1), 30);
  unit text := case when least(greatest(coalesce(days, 7), 1), 30) = 1 then 'hour' else 'day' end;
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators see page speed.' using errcode = '42501';
  end if;

  return query
    select date_trunc(unit, s.created_at, 'America/Los_Angeles'),
           count(*),
           (percentile_cont(0.5) within group (order by s.ms))::integer,
           (percentile_cont(0.9) within group (order by s.ms))::integer
      from public.page_speed_samples s
     where s.kind = 'load' and s.metric = coalesce(timing, 'first-paint')
       and s.created_at > now() - make_interval(days => span)
     group by 1
     order by 1;
end;
$function$
;

create or replace function public.admin_plan_usage()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  month_start timestamptz := date_trunc('month', now(), 'UTC');
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read the plan''s usage.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'database_limit', 500 * 1024 * 1024,
    'files_bytes', coalesce((select sum((o.metadata ->> 'size')::bigint) from storage.objects o), 0),
    'files_limit', 1024 * 1024 * 1024,
    'buckets', coalesce((
      select jsonb_agg(jsonb_build_object('bucket', b.bucket_id, 'bytes', b.bytes, 'files', b.files)
                       order by b.bytes desc)
        from (select o.bucket_id, sum((o.metadata ->> 'size')::bigint) as bytes, count(*) as files
                from storage.objects o group by o.bucket_id) b), '[]'),
    'tables', coalesce((
      select jsonb_agg(jsonb_build_object('table', t.name, 'bytes', t.bytes) order by t.bytes desc)
        from (select n.nspname || '.' || c.relname as name, pg_total_relation_size(c.oid) as bytes
                from pg_class c join pg_namespace n on n.oid = c.relnamespace
               where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema')
               order by pg_total_relation_size(c.oid) desc
               limit 8) t), '[]'),
    'connections', (select count(*) from pg_stat_activity where datname = current_database()),
    'connections_limit', current_setting('max_connections')::integer,
    -- Only what the logs carry a size for (photographs mostly do, small
    -- answers mostly do not), so at least this much.
    'sent_bytes_month', coalesce((select sum(r.bytes) from public.request_log r where r.at >= month_start), 0),
    'sent_limit', 5::bigint * 1024 * 1024 * 1024,
    'month_start', month_start,
    'members_active_month', (select count(*) from auth.users u where u.last_sign_in_at >= month_start),
    'active_limit', 50000
  );
end;
$function$
;

create or replace function public.admin_query_window(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(query text, calls bigint, total_ms integer, mean_ms numeric, usual_mean_ms numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read the request logs.' using errcode = '42501';
  end if;
  return query
    with w as (
      select q.queryid, min(q.query) as query, sum(q.calls)::bigint as calls, sum(q.total_ms) as total
        from public.query_stats q
       where q.at >= p_from and q.at < least(p_to, p_from + interval '1 day')
       group by q.queryid
       order by sum(q.total_ms) desc
       limit 15
    ),
    usual as (
      select q.queryid, sum(q.total_ms) / nullif(sum(q.calls), 0) as mean
        from public.query_stats q
       where q.queryid in (select w.queryid from w)
         and q.at >= p_from - interval '7 days' and q.at < p_from
       group by q.queryid
    )
    select w.query, w.calls, round(w.total)::integer,
           round((w.total / nullif(w.calls, 0))::numeric, 1),
           round(u.mean::numeric, 1)
      from w left join usual u on u.queryid = w.queryid
     order by w.total desc;
end;
$function$
;

create or replace function public.admin_request_counts(p_days integer DEFAULT 21)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t0 timestamptz;
  t1 timestamptz := date_trunc('hour', now());
  slots integer;
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read the request logs.' using errcode = '42501';
  end if;
  slots := greatest(1, least(coalesce(p_days, 21), 30)) * 4;
  -- Stretches start at 0, 6, 12 and 18 o'clock UTC.
  t1 := date_trunc('day', t1) + floor(extract(hour from t1) / 6) * interval '6 hours';
  t0 := t1 - slots * interval '6 hours';

  return (
    with b as (
      select r.endpoint,
             floor(extract(epoch from (r.bucket - t0)) / 21600)::integer as slot,
             sum(r.requests)::bigint as n
        from public.request_log_5min r
       where r.bucket >= t0 and r.bucket < t1 + interval '6 hours'
       group by 1, 2
    ),
    series as (
      select e.endpoint,
             jsonb_agg(coalesce(b.n, 0) order by s.slot) as counts
        from (select distinct endpoint from b) e
       cross join generate_series(0, slots) as s(slot)
        left join b on b.endpoint = e.endpoint and b.slot = s.slot
       group by e.endpoint
    )
    select jsonb_build_object(
      'from', t0,
      'hours', 6,
      'total', (
        select jsonb_agg(coalesce((select sum(b.n) from b where b.slot = s.slot), 0) order by s.slot)
          from generate_series(0, slots) as s(slot)),
      'endpoints', coalesce((select jsonb_object_agg(endpoint, counts) from series), '{}'::jsonb))
  );
end;
$function$
;

create or replace function public.admin_request_timeline(p_days integer DEFAULT 1)
 RETURNS TABLE(bucket timestamp with time zone, requests bigint, p50_ms integer, p90_ms integer, errors bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  days integer := least(greatest(coalesce(p_days, 1), 1), 90);
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read the request logs.' using errcode = '42501';
  end if;

  if days <= 7 then
    return query
      select date_trunc('hour', r.at), count(*),
             (percentile_cont(0.5) within group (order by r.ms))::integer,
             (percentile_cont(0.9) within group (order by r.ms))::integer,
             count(*) filter (where r.status >= 500 or r.status = 0)
        from public.request_log r
       where r.at > now() - make_interval(days => days)
         and r.ms is not null
       group by 1
       order by 1;
  else
    -- By day, from the 5-minute summaries: the day's typical is the middle of
    -- its 5-minute typicals, weighted by how busy each was; its slow end the
    -- same of their slow ends.
    return query
      select date_trunc('day', s.bucket, 'America/Los_Angeles'), sum(s.requests)::bigint,
             (percentile_cont(0.5) within group (order by s.p50_ms))::integer,
             (percentile_cont(0.5) within group (order by s.p90_ms))::integer,
             sum(s.errors)::bigint
        from public.request_log_5min s
       where s.bucket > now() - make_interval(days => days)
       group by 1
       order by 1;
  end if;
end;
$function$
;

create or replace function public.admin_request_visit(p_visit text, p_around timestamp with time zone)
 RETURNS TABLE(at timestamp with time zone, endpoint text, method text, ms integer, status smallint, device text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read the request logs.' using errcode = '42501';
  end if;
  -- A visit is one day's scrambled session: its requests within that day.
  return query
    select r.at, r.endpoint, r.method, r.ms, r.status, r.device
      from public.request_log r
     where r.visit = p_visit
       and r.at > p_around - interval '12 hours'
       and r.at < p_around + interval '12 hours'
     order by r.at
     limit 400;
end;
$function$
;

create or replace function public.admin_request_window(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t0 timestamptz := p_from;
  t1 timestamptz := least(p_to, p_from + interval '1 day');
  result jsonb;
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read the request logs.' using errcode = '42501';
  end if;
  if t0 is null or t1 is null or t1 <= t0 then
    return null;
  end if;

  with w as (
    select r.* from public.request_log r where r.at >= t0 and r.at < t1 and r.ms is not null
  )
  select jsonb_build_object(
    'requests', (select count(*) from w),
    'visits', (select count(distinct w.visit) from w),
    'endpoints', coalesce((
      select jsonb_agg(e order by (e->>'p90_ms')::integer desc) from (
        select jsonb_build_object(
                 'endpoint', w.endpoint, 'requests', count(*),
                 'p50_ms', (percentile_cont(0.5) within group (order by w.ms))::integer,
                 'p90_ms', (percentile_cont(0.9) within group (order by w.ms))::integer,
                 'max_ms', max(w.ms),
                 'errors', count(*) filter (where w.status >= 400 or w.status = 0)) as e
          from w group by w.endpoint
          order by (percentile_cont(0.9) within group (order by w.ms)) desc
          limit 15
      ) x), '[]'),
    'devices', coalesce((
      select jsonb_agg(jsonb_build_object(
               'device', d.device, 'requests', d.n, 'p50_ms', d.p50, 'p90_ms', d.p90) order by d.n desc)
        from (
          select coalesce(w.device, 'unknown') as device, count(*) as n,
                 (percentile_cont(0.5) within group (order by w.ms))::integer as p50,
                 (percentile_cont(0.9) within group (order by w.ms))::integer as p90
            from w group by 1
        ) d), '[]'),
    'slowest', coalesce((
      select jsonb_agg(jsonb_build_object(
               'at', s.at, 'endpoint', s.endpoint, 'ms', s.ms, 'status', s.status,
               'device', s.device, 'visit', s.visit) order by s.ms desc)
        from (select * from w order by w.ms desc limit 20) s), '[]'),
    'failed', coalesce((
      select jsonb_agg(jsonb_build_object(
               'at', f.at, 'endpoint', f.endpoint, 'ms', f.ms, 'status', f.status,
               'device', f.device, 'visit', f.visit) order by f.at)
        from (
          select r.* from public.request_log r
           where r.at >= t0 and r.at < t1 and (r.status >= 400 or r.status = 0)
           order by r.at desc
           limit 50
        ) f), '[]')
  ) into result;
  return result;
end;
$function$
;

create or replace function public.admin_share_board(p_limit integer DEFAULT 300)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  cap integer := least(greatest(coalesce(p_limit, 300), 1), 1000);
  result jsonb;
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;

  with
  links as (
    select l.*,
           case when l.kind = 'invite' and l.how = 'copy' then 'link'
                else l.kind || ':' || l.how end as button
      from public.share_links l
  ),
  -- Who joined by an invite: its email's sender, or its code's maker.
  by_invite as (
    select m.id as member, m.created_at as at,
           coalesce(q.admin_id, i.invited_by_member_id) as credit,
           coalesce(
             (select k.button
                from public.share_link_visits v join links k on k.id = v.link_id
               where v.member_id = m.id and v.came = 'joined' and k.kind = 'invite'
               limit 1),
             case when q.id is null then 'invite_email'
                  when q.made_to_share then 'post_invite'
                  else coalesce(q.made_as, 'code') end
           ) as button
      from public.members m
      join public.invites i on i.id = m.invite_id
      left join public.qr_codes q on q.id = i.qr_code_id
     where coalesce(q.admin_id, i.invited_by_member_id) is not null
  ),
  -- Who joined through a share link, unless an invite already says whose.
  by_link as (
    select v.member_id as member, v.at, k.member_id as credit, k.button
      from public.share_link_visits v
      join links k on k.id = v.link_id
     where v.came = 'joined'
       and not exists (select 1 from by_invite b where b.member = v.member_id)
  ),
  joins as (
    select * from by_invite union all select * from by_link
  ),
  returns as (
    select distinct k.member_id as credit, v.member_id as member, k.button
      from public.share_link_visits v
      join links k on k.id = v.link_id
     where v.came = 'returned'
  ),
  -- Every press of a button: share links' presses, invite emails sent, and
  -- codes made (Make a link both makes the code and copies it: counted once).
  presses as (
    select k.button, k.member_id as who, k.how
      from public.share_link_taps t
      join links k on k.id = t.link_id
     where k.button <> 'link'
    union all
    select 'invite_email', i.invited_by_member_id, 'email'
      from public.invites i
     where i.sent_at is not null and i.email is not null
    union all
    select case when q.made_to_share then 'post_invite' else coalesce(q.made_as, 'code') end,
           q.admin_id, 'code'
      from public.qr_codes q
  ),
  -- Openings: of a share link, and of an invite email.
  opens as (
    select k.button
      from public.share_link_visits v
      join links k on k.id = v.link_id
    union all
    select 'invite_email'
      from public.invites i
     where i.sent_at is not null and i.email is not null
       and (i.opened_at is not null or i.link_opened_at is not null)
  ),
  buttons as (
    select x.button,
           (select count(*) from presses p where p.button = x.button) as presses,
           (select count(distinct p.who) from presses p where p.button = x.button) as people,
           (select count(*) from opens o where o.button = x.button) as opens,
           (select count(*) from joins j where j.button = x.button) as joined,
           (select count(distinct r.member) from returns r where r.button = x.button) as came_back
      from (select button from presses union select button from joins
            union select button from returns) x
  ),
  people as (
    select credit from joins union select credit from returns
    union select who from presses where who is not null
  ),
  board as (
    select p.id, p.display_name,
           (select count(*) from joins j where j.credit = p.id) as joined,
           (select count(distinct r.member) from returns r where r.credit = p.id) as came_back,
           (select count(*) from presses x where x.who = p.id and x.how in ('copy', 'share')) as shares,
           (select count(*) from presses x where x.who = p.id and x.how = 'email'
               and x.button = 'ask:email') as asks,
           (select count(*) from presses x where x.who = p.id and x.button = 'invite_email') as emails,
           (select count(*) from presses x where x.who = p.id and x.how = 'code') as codes,
           (select coalesce(jsonb_object_agg(g.button, g.n), '{}'::jsonb)
              from (select j.button, count(*) as n from joins j where j.credit = p.id group by 1) g) as joined_by,
           (select coalesce(jsonb_object_agg(g.button, g.n), '{}'::jsonb)
              from (select r.button, count(distinct r.member) as n from returns r where r.credit = p.id group by 1) g) as came_back_by
      from people x
      join public.members p on p.id = x.credit
  ),
  shown as (
    select k.*,
           (select min(t.at) from public.share_link_taps t where t.link_id = k.id) as first_tap,
           (select max(t.at) from public.share_link_taps t where t.link_id = k.id) as last_tap,
           (select max(v.at) from public.share_link_visits v where v.link_id = k.id) as last_visit
      from links k
     where exists (select 1 from public.share_link_taps t where t.link_id = k.id)
        or exists (select 1 from public.share_link_visits v where v.link_id = k.id)
  ),
  latest as (
    select s.*, greatest(s.last_tap, s.last_visit) as last_at
      from shown s
     order by greatest(s.last_tap, s.last_visit) desc nulls last
     limit cap
  )
  select jsonb_build_object(
    'asOf', now(),
    'board', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', b.id, 'name', b.display_name,
               'joined', b.joined, 'cameBack', b.came_back,
               'shares', b.shares, 'asks', b.asks, 'emails', b.emails, 'codes', b.codes,
               'joinedBy', b.joined_by, 'cameBackBy', b.came_back_by
             ) order by b.joined + b.came_back desc, b.joined desc,
                        b.shares + b.asks + b.emails + b.codes desc, b.display_name)
        from board b
    ), '[]'::jsonb),
    'buttons', coalesce((
      select jsonb_agg(jsonb_build_object(
               'button', u.button, 'presses', u.presses, 'people', u.people,
               'opens', u.opens, 'joined', u.joined, 'cameBack', u.came_back
             ) order by u.joined + u.came_back desc, u.joined desc, u.presses desc, u.button)
        from buttons u
    ), '[]'::jsonb),
    'links', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id,
               'kind', s.kind,
               'button', s.button,
               'path', s.path,
               'title', s.title,
               'by', jsonb_build_object('id', s.member_id,
                       'name', (select m.display_name from public.members m where m.id = s.member_id)),
               'askedMember', case when s.kind = 'ask' then (
                   select jsonb_build_object('id', m.id, 'name', m.display_name)
                     from public.members m where m.id::text = s.target) end,
               'firstTapAt', s.first_tap,
               'lastTapAt', s.last_tap,
               'lastAt', s.last_at,
               'presses', (select count(*) from public.share_link_taps t where t.link_id = s.id),
               'opens', (select count(*) from public.share_link_visits v where v.link_id = s.id),
               'people', coalesce((
                 select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.display_name,
                                                     'came', v.came, 'at', v.at)
                                  order by v.at)
                   from public.share_link_visits v
                   join public.members m on m.id = v.member_id
                  where v.link_id = s.id and v.came in ('joined', 'returned')
               ), '[]'::jsonb)
             ) order by s.last_at desc nulls last)
        from latest s
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$function$
;

create or replace function public.admin_shown_errors(p_days integer DEFAULT 7)
 RETURNS TABLE(message text, source text, screen text, times bigint, devices text[], app_versions text[], first_at timestamp with time zone, last_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read the app''s errors.' using errcode = '42501';
  end if;
  return query
    select e.message, e.source, e.screen, count(*),
           array_agg(distinct e.device) filter (where e.device is not null),
           (array_agg(distinct e.app_version) filter (where e.app_version is not null))[1:5],
           min(e.at), max(e.at)
      from public.app_errors e
     where e.kind = 'shown'
       and e.at > now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 90))
     group by e.message, e.source, e.screen
     order by max(e.at) desc
     limit 200;
end;
$function$
;

create or replace function public.admin_sign_in_methods(period text DEFAULT 'all'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  span interval;
  since timestamptz;
  until timestamptz;
  result jsonb;
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;

  span := case period
    when '24h' then interval '1 day' when 'prev24h' then interval '1 day'
    when '7d' then interval '7 days' when 'prev7d' then interval '7 days'
    when '30d' then interval '30 days' when 'prev30d' then interval '30 days'
    when 'all' then null
  end;
  if period is null or (span is null and period <> 'all') then
    raise exception 'Unknown period: %', period using errcode = '22023';
  end if;
  until := case when period like 'prev%' then now() - span else now() end;
  since := coalesce(until - span, '-infinity'::timestamptz);

  with
  first_identity as (
    select distinct on (i.user_id) i.user_id, i.provider
      from auth.identities i
     order by i.user_id, i.created_at, i.id
  ),
  linked as (
    select i.user_id, jsonb_agg(distinct i.provider order by i.provider) as methods
      from auth.identities i
     group by i.user_id
  ),
  in_period as (
    select * from public.sign_ins s where s.at >= since and s.at < until
  ),
  latest as (
    select distinct on (s.user_id) s.user_id, s.at, s.method, s.home_screen
      from public.sign_ins s
     order by s.user_id, s.at desc
  ),
  per_account as (
    select p.user_id, count(*) as sign_ins,
           jsonb_agg(distinct p.method order by p.method) as methods
      from in_period p
     group by p.user_id
  ),
  -- The invite that let them in; before they are a member, the one they claimed.
  arrival as (
    select distinct on (u.id) u.id as account, i.*
      from auth.users u
      left join public.members m on m.id = u.id
      join public.invites i on i.id = m.invite_id or (m.invite_id is null and i.claimed_by = u.id)
     order by u.id, i.created_at desc
  ),
  came as (
    select a.account, jsonb_build_object(
             'way', case
               when a.qr_code_id is not null then 'qr'
               when a.joined_while_open then 'open'
               when coalesce(a.invited_by_organization_id, a.for_organization_id) is not null then 'organization'
               else 'member'
             end,
             'by', case
               when a.qr_code_id is not null then coalesce(qo.name, q.event_name)
               when a.joined_while_open then null
               else coalesce(o.name, im.display_name)
             end,
             'event', q.event_name,
             'madeBy', mk.display_name,
             'madeAt', q.created_at,
             'madeAs', case when q.id is null then null when q.made_to_share then 'share' else q.made_as end
           ) as came_by
      from arrival a
      left join public.qr_codes q on q.id = a.qr_code_id
      left join public.organizations qo on qo.id = q.organization_id
      left join public.members mk on mk.id = q.admin_id
      left join public.organizations o
        on o.id = coalesce(a.invited_by_organization_id, a.for_organization_id)
      left join public.members im on im.id = a.invited_by_member_id
  ),
  accounts as (
    select u.id, u.email, u.created_at,
           f.provider as signed_up_with,
           coalesce(l.methods, '[]'::jsonb) as methods,
           m.id is not null as member, m.display_name, m.username::text as username, m.status,
           la.at as last_at, la.method as last_method, coalesce(la.home_screen, false) as last_home_screen,
           coalesce(pa.sign_ins, 0) as sign_ins,
           coalesce(pa.methods, '[]'::jsonb) as period_methods,
           c.came_by,
           exists (select 1 from public.invite_requests r where r.email::text = lower(u.email::text)) as asked
      from auth.users u
      left join first_identity f on f.user_id = u.id
      left join linked l on l.user_id = u.id
      left join public.members m on m.id = u.id
      left join latest la on la.user_id = u.id
      left join per_account pa on pa.user_id = u.id
      left join came c on c.account = u.id
  ),
  made as (
    select * from accounts a where a.created_at >= since and a.created_at < until
  )
  select jsonb_build_object(
    'asOf', now(),
    'period', period,
    'recordedSince', (select min(s.at) from public.sign_ins s),
    'signUps', coalesce((
      select jsonb_object_agg(g.method, g.n)
        from (select signed_up_with as method, count(*) as n
                from made where signed_up_with is not null group by 1) g
    ), '{}'::jsonb),
    'signIns', coalesce((
      select jsonb_object_agg(g.method, jsonb_build_object('signIns', g.n, 'people', g.people))
        from (select p.method, count(*) as n, count(distinct p.user_id) as people
                from in_period p group by 1) g
    ), '{}'::jsonb),
    'cameBy', coalesce((
      select jsonb_object_agg(g.way, g.n)
        from (select a.came_by ->> 'way' as way, count(*) as n
                from made a where a.came_by is not null group by 1) g
    ), '{}'::jsonb),
    'homeScreen', (
      select jsonb_build_object('signIns', count(*), 'people', count(distinct p.user_id))
        from in_period p where p.home_screen
    ),
    'accounts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', a.id,
               'name', a.display_name,
               'username', a.username,
               'email', case when a.member then null else a.email end,
               'member', a.member,
               'status', a.status,
               'createdAt', a.created_at,
               'signedUpWith', a.signed_up_with,
               'methods', a.methods,
               'lastSignInAt', a.last_at,
               'lastSignInMethod', a.last_method,
               'lastSignInHomeScreen', a.last_home_screen,
               'signIns', a.sign_ins,
               'signInMethods', a.period_methods,
               'cameBy', a.came_by,
               'askedForInvite', a.asked
             ) order by a.last_at desc nulls last, a.created_at desc)
        from accounts a
       where (a.created_at >= since and a.created_at < until) or a.sign_ins > 0
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$function$
;

create or replace function public.admin_surveys()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', s.id, 'question', s.question, 'kind', s.kind, 'choices', s.choices,
             'audience', s.audience, 'groupName', s.group_name, 'state', s.state, 'anonymous', s.anonymous, 'status', s.status,
             'startedAt', s.started_at, 'endedAt', s.ended_at,
             'answered', (select count(*) from public.survey_responses r
                           where r.survey_id = s.id and r.outcome = 'answered'),
             'dismissed', (select count(*) from public.survey_responses r
                            where r.survey_id = s.id and r.outcome = 'dismissed'),
             'counts', case s.kind
               when 'choice' then (
                 select jsonb_agg((select count(*) from public.survey_answers a
                                    where a.survey_id = s.id and a.choice = i) order by i)
                   from generate_series(0, cardinality(s.choices) - 1) i)
               when 'scale' then (
                 select jsonb_agg((select count(*) from public.survey_answers a
                                    where a.survey_id = s.id and a.score = i) order by i)
                   from generate_series(1, 5) i)
             end,
             'words', case when s.kind = 'text' then coalesce((
               select jsonb_agg(jsonb_build_object(
                        'words', a.words,
                        'on', a.answered_on,
                        'name', (select m.display_name from public.members m where m.id = a.member_id)
                      ) order by a.answered_on desc, a.answered_at desc nulls last)
                 from (select * from public.survey_answers a
                        where a.survey_id = s.id
                        order by a.answered_on desc limit 300) a
             ), '[]'::jsonb) end
           ) order by s.status = 'ended', s.started_at desc)
      from public.surveys s
  ), '[]'::jsonb);
end;
$function$
;

create or replace function public.admin_uptime(p_days integer DEFAULT 7)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  days integer := least(greatest(coalesce(p_days, 7), 1), 90);
  since timestamptz := now() - make_interval(days => days);
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read the uptime.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'checks', (select count(*) from private.uptime_checks c where c.asked_at > since and c.ok is not null),
    'failed', (select count(*) from private.uptime_checks c where c.asked_at > since and c.ok = false),
    'first_at', (select min(c.asked_at) from private.uptime_checks c),
    'latest', (select jsonb_build_object('at', c.asked_at, 'ok', c.ok, 'ms', c.ms, 'error', c.error)
                 from private.uptime_checks c where c.ok is not null
                order by c.asked_at desc limit 1),
    -- By hour: how many checks failed, and the slowest answer.
    'hours', coalesce((
      select jsonb_agg(jsonb_build_object('hour', h.hour, 'checks', h.checks, 'failed', h.failed,
                                          'p50_ms', h.p50, 'max_ms', h.max_ms) order by h.hour)
        from (select date_trunc('hour', c.asked_at) as hour, count(*) as checks,
                     count(*) filter (where not c.ok) as failed,
                     (percentile_cont(0.5) within group (order by c.ms))::integer as p50,
                     max(c.ms) as max_ms
                from private.uptime_checks c
               where c.asked_at > since and c.ok is not null
               group by 1) h), '[]'),
    -- Stretches with no check at all: the database or its scheduler was not
    -- running, which a check cannot report on itself.
    'gaps', coalesce((
      select jsonb_agg(jsonb_build_object('from', g.prev_at, 'to', g.asked_at) order by g.asked_at desc)
        from (select c.asked_at, lag(c.asked_at) over (order by c.asked_at) as prev_at
                from private.uptime_checks c where c.asked_at > since) g
       where g.asked_at - g.prev_at > interval '15 minutes'), '[]'),
    'alerts', coalesce((
      select jsonb_agg(jsonb_build_object('kind', a.kind, 'opened_at', a.opened_at,
                                          'closed_at', a.closed_at, 'detail', a.detail)
                       order by a.opened_at desc)
        from private.admin_alerts a where a.opened_at > since), '[]')
  );
end;
$function$
;
