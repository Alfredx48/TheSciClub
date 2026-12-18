-- ============================================================================
-- Admin stats count members, not bots
-- ============================================================================
-- Ran, 2026-12-17: "admin stats should not count bots as members".
--
-- An API key posts as a bot of its own (20261217230000): a members row with
-- is_bot, behind an auth account nobody signs in to. Every admin count read
-- members or auth.users and so counted each bot as a member, a sign-up and,
-- once it wrote, an active member. Each function below is restated as it
-- stands, with only "and not a bot" added where it counts:
--
--   admin_member_counts        the Members list's totals
--   admin_member_search        the Members list itself (a member opened by id
--                              still opens, a bot included)
--   admin_club_stats           members, joined, the sign-up funnel, and what
--                              was written (a bot's messages and posts are not
--                              a member's activity)
--   admin_club_comeback        the come-back funnel and monthly retention
--   admin_sign_in_methods      the accounts made and signed in
--   admin_member_devices       the members on Devices
--   admin_member_reach, admin_member_ways, admin_member_sign_in_ways
--                              what the Members list shows of each member
--
-- Bots are seen on the admin site's API keys page instead. Nothing else
-- changes; the grants stay as they were.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_member_counts()
 RETURNS TABLE(everyone bigint, joined bigint, directory bigint, attention bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return query
  select count(*),
         count(*) filter (where not m.is_seed),
         count(*) filter (where m.is_seed),
         count(*) filter (where not m.is_seed
                            and (m.status <> 'active' or public.active_strike_count(m.id) > 0))
    from public.members m
   where not m.is_bot;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_member_search(p_query text DEFAULT NULL::text, p_filter text DEFAULT 'all'::text, p_member uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, display_name text, phone text, type text, status text, is_admin boolean, is_seed boolean, city text, state text, level_range text, exact_level text, show_in_browse boolean, created_at timestamp with time zone, updated_at timestamp with time zone, invites_used integer, strikes integer, unlimited_invites boolean, email text, username text, total bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  q text := lower(btrim(coalesce(p_query, '')));
  -- Typed as a phone number: match its digits, however they are spaced.
  digits text := case when btrim(coalesce(p_query, '')) ~ '^[+\d\s()-]+$'
                      then regexp_replace(p_query, '\D', '', 'g') end;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  if coalesce(p_filter, 'all') not in ('all', 'joined', 'directory', 'attention', 'active') then
    raise exception 'Unknown filter: %', p_filter using errcode = '22023';
  end if;

  return query
  with roster as (
    select m.*,
           private.account_email(m.id) as account_email,
           public.active_strike_count(m.id) as strike_count
      from public.members m
     where (p_member is null and not m.is_bot) or m.id = p_member
  ),
  found as (
    select r.*
      from roster r
     where case coalesce(p_filter, 'all')
             when 'joined' then not r.is_seed
             when 'directory' then r.is_seed
             when 'attention' then not r.is_seed and (r.status <> 'active' or r.strike_count > 0)
             when 'active' then not r.is_seed and r.status = 'active'
             else true
           end
       and (
         q = ''
         -- Each typed word starts a word (the owner, 2026-11-06): "ran" finds
         -- Ran, not Pranav. Punctuation starts a word too, so "parakh" finds
         -- pranav.parakh and "example" finds ran@example.com. What is typed is
         -- matched literally: every character but a letter or digit escaped.
         or not exists (
           select 1
             from regexp_split_to_table(q, '\s+') as typed(word)
            where ltrim(typed.word, '@#') <> ''
              and lower(concat_ws(' ', r.display_name, r.account_email, r.username::text, r.phone,
                                  r.city, r.state, r.type, r.status,
                                  case when r.is_admin then 'admin' end))
                  !~ ('(^|[^[:alnum:]])'
                      || regexp_replace(ltrim(typed.word, '@#'), '([^[:alnum:]])', '\\\1', 'g'))
         )
         or (digits <> '' and regexp_replace(coalesce(r.phone, ''), '\D', '', 'g') like '%' || digits || '%')
       )
  )
  select f.id, f.display_name, f.phone, f.type, f.status, f.is_admin, f.is_seed,
         f.city, f.state, f.level_range, f.exact_level, f.show_in_browse,
         f.created_at, f.updated_at,
         public.live_invite_count(f.id),
         f.strike_count,
         (
           f.is_admin
           or f.type = 'organization'
           or exists (
             select 1
               from public.organization_representatives rep
               join public.organizations o on o.id = rep.organization_id and o.removed_at is null
              where rep.member_id = f.id
           )
           or exists (select 1 from public.club_partners cp where cp.member_id = f.id)
         ),
         f.account_email,
         f.username::text,
         count(*) over ()
    from found f
   -- Exactly what was typed first, so "Sam Lee" is not lost among newer
   -- names that contain it; then newest first.
   order by coalesce(q <> '' and q in (lower(f.display_name), lower(f.username::text), lower(f.account_email)), false) desc,
            f.created_at desc, f.id desc
   limit least(greatest(coalesce(p_limit, 50), 1), 200)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_club_stats(period text DEFAULT 'all'::text)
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
       and not m.is_bot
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
  all_activity as (
    select 'question' as kind, t.author_id as who, t.created_at as at from public.chat_topics t
    union all
    select 'reply', p.author_id, p.created_at from posts p where not p.opening
    union all
    select 'message', c.author_id, c.created_at from public.chat_messages c
    union all
    select 'rsvp', r.member_id, r.created_at from public.event_rsvps r
  ),
  -- What a key's bot wrote is not a member's activity (20261217233000).
  activity as (
    select a.* from all_activity a
     where not exists (select 1 from public.members b where b.id = a.who and b.is_bot)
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
       and not m.is_bot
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
       and not coalesce(m.is_bot, false)
  )
  select jsonb_build_object(
    'asOf', now(),
    'period', period,
    'members', (select count(*) from current_members),
    'joined', (
      select count(*) from public.members m
       where m.created_at >= since and m.created_at < until and not m.is_bot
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_club_comeback(period text DEFAULT 'all'::text)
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
       and not m.is_bot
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
       and not coalesce(m.is_bot, false)
  ),
  week_old as (
    select * from cohort where member and joined <= now() - interval '7 days'
  ),
  months as (
    select (date_trunc('month', m.created_at at time zone zone))::date as month, m.id, m.created_at
      from public.members m
     where m.created_at at time zone zone >= first_month
       and not m.is_bot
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_sign_in_methods(period text DEFAULT 'all'::text)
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
     where not coalesce(m.is_bot, false)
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_member_devices()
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
         and not m.is_bot
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_member_reach()
 RETURNS TABLE(member_id uuid, push_devices integer, home_screen_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return query
    select m.id,
           (select count(*)::int from public.push_subscriptions s where s.member_id = m.id),
           (select max(si.at) from public.sign_ins si where si.user_id = m.id and si.home_screen)
      from public.members m
     where not m.is_bot;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_member_ways()
 RETURNS TABLE(member_id uuid, iphone_app_at timestamp with time zone, android_app_at timestamp with time zone, home_screen_at timestamp with time zone, browser_at timestamp with time zone, last_seen_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return query
    with checks as (
      select c.member_id as id,
             max(c.seen_at) filter (where c.surface = 'app' and c.os in ('iOS', 'iPadOS')) as iphone,
             max(c.seen_at) filter (where c.surface = 'app' and c.os = 'Android') as android,
             max(c.seen_at) filter (where c.surface = 'home_screen') as home_screen,
             max(c.seen_at) filter (where c.surface = 'browser') as browser,
             max(c.seen_at) as seen
        from public.member_device_checks c
       group by c.member_id
    ),
    tokens as (
      select p.member_id as id,
             max(p.created_at) filter (where p.endpoint like 'apns:%') as apns,
             max(p.created_at) filter (where p.endpoint like 'fcm:%') as fcm
        from public.push_subscriptions p
       where p.endpoint like 'apns:%' or p.endpoint like 'fcm:%'
       group by p.member_id
    ),
    ways as (
      select m.id,
             ck.iphone, ck.android, ck.home_screen, ck.browser, ck.seen,
             t.apns, t.fcm,
             a.at as app_seen
        from public.members m
        left join checks ck on ck.id = m.id
        left join tokens t on t.id = m.id
        left join private.app_seen a on a.user_id = m.id
       where not m.is_seed
         and not m.is_bot
    )
    select w.id,
           coalesce(
             greatest(w.iphone, w.apns),
             case when w.android is null and w.fcm is null then w.app_seen end
           ),
           greatest(w.android, w.fcm,
                    case when w.android is not null or w.fcm is not null then w.app_seen end),
           w.home_screen,
           w.browser,
           greatest(w.seen, w.app_seen)
      from ways w;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_member_sign_in_ways()
 RETURNS TABLE(member_id uuid, signed_up_with text, linked text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return query
    select m.id,
           (array_agg(i.provider::text order by i.created_at, i.id))[1],
           array_agg(distinct i.provider::text)
      from public.members m
      join auth.identities i on i.user_id = m.id
     where not m.is_seed
       and not m.is_bot
     group by m.id;
end;
$function$;
