-- ============================================================================
-- A member's page says when they were last here, in hours, and more
-- ============================================================================
-- The owner, 2026-12-10, on the administrators' part of a member's page:
-- "Last active should be how many hours ago they were last active. Days
-- active should show two numbers, days active in last 7 days and days active
-- in last 30 days. Have App Version: Which should either be web, iOS or
-- Android with a version number. Also most recent notification, e-mail, or
-- text."
--
-- * lastActive: the latest of everything that says they were here (activity
--   below), not only each day's first device check, so it is right to the hour.
-- * activeLast7 / activeLast30: days with any of it, in Pacific time.
-- * appVersions: the latest version of each way they come. The device check
--   now carries the store app's own version ("1.4 (52)"); a store app built
--   before it sends none, and a notified device's is used instead.
-- * lastSent: the latest push, email and text the club sent them.
--
-- Expand only: a new column; note_device takes one more argument, with a
-- default, so the apps already installed call it as before; the story keeps
-- every key it had (activeDays and the rest) for the apps that read them.
-- ============================================================================

alter table public.member_device_checks
  add column if not exists app_version text check (char_length(app_version) <= 30);

-- A second note_device beside the first would make the old call ambiguous, so
-- the one with ten arguments makes way for the one with eleven, in one go.
drop function if exists public.note_device(text, text, text, text, integer, integer, numeric, text, text, text);

create function public.note_device(
  p_surface text,
  p_browser text,
  p_browser_version text,
  p_os text,
  p_screen_width integer,
  p_screen_height integer,
  p_pixel_ratio numeric,
  p_color_scheme text,
  p_notifications text,
  p_app_built text,
  p_app_version text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  member uuid := auth.uid();
begin
  if member is null or not exists (
    select 1 from public.members m where m.id = member and m.status = 'active'
  ) then
    return false;
  end if;
  if exists (
    select 1 from public.member_device_checks c
     where c.member_id = member
       and c.seen_at > now() - interval '24 hours'
       and c.surface = p_surface
       and c.os is not distinct from left(p_os, 40)
       and c.browser is not distinct from left(p_browser, 40)
  ) or (
    select count(*) from public.member_device_checks c
     where c.member_id = member and c.seen_at > now() - interval '24 hours'
  ) >= 5 then
    return false;
  end if;

  insert into public.member_device_checks (
    member_id, surface, browser, browser_version, os, screen_width, screen_height,
    pixel_ratio, color_scheme, notifications, app_built, app_version
  )
  values (
    member, p_surface, left(p_browser, 40), left(p_browser_version, 20), left(p_os, 40),
    p_screen_width, p_screen_height, round(p_pixel_ratio, 2), p_color_scheme,
    p_notifications, left(p_app_built, 20), left(p_app_version, 30)
  );

  delete from public.member_device_checks c
   where c.member_id = member and c.seen_at < now() - interval '180 days';
  return true;
end;
$$;

revoke all on function public.note_device(text, text, text, text, integer, integer, numeric, text, text, text, text)
  from public, anon;
grant execute on function public.note_device(text, text, text, text, integer, integer, numeric, text, text, text, text)
  to authenticated;

create or replace function public.admin_member_story(p_member uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;

  with
  m as (
    select * from public.members where id = p_member
  ),
  inv as (
    select i.* from public.invites i join m on m.invite_id = i.id
  ),
  came as (
    select jsonb_build_object(
      'way', case
        when inv.qr_code_id is not null then 'qr'
        when inv.joined_while_open then 'open'
        when coalesce(inv.invited_by_organization_id, inv.for_organization_id) is not null then 'organization'
        else 'member'
      end,
      'claimedProfile', inv.seed_member_id is not null,
      'registered', inv.event_registration_id is not null,
      'invitedAt', inv.created_at,
      'sentAt', inv.sent_at,
      'emailOpenedAt', inv.opened_at,
      'linkOpenedAt', inv.link_opened_at,
      'acceptedAt', coalesce(inv.claimed_at, inv.consumed_at),
      'by', case when inv.invited_by_member_id is null then null else jsonb_build_object(
              'id', inv.invited_by_member_id,
              'name', (select b.display_name from public.members b where b.id = inv.invited_by_member_id)) end,
      'organization', (select o.name from public.organizations o
                        where o.id = coalesce(inv.invited_by_organization_id, inv.for_organization_id)),
      'qrCode', (select jsonb_build_object(
                     'event', q.event_name,
                     'organization', qo.name,
                     'madeBy', case when mk.id is null then null
                                 else jsonb_build_object('id', mk.id, 'name', mk.display_name) end,
                     'madeAt', q.created_at,
                     'madeAs', case when q.made_to_share then 'share' else q.made_as end,
                     'asPartner', q.made_as_partner,
                     'post', (select jsonb_build_object('id', t.id, 'roomId', t.room_id, 'title', t.title)
                                from public.chat_topics t where t.id = q.topic_id))
                   from public.qr_codes q
                   left join public.organizations qo on qo.id = q.organization_id
                   left join public.members mk on mk.id = q.admin_id
                  where q.id = inv.qr_code_id),
      'event', (select jsonb_build_object('id', e.id, 'title', e.title)
                  from public.events e
                 where e.id = coalesce(inv.event_id,
                         (select r.event_id from public.event_registrations r where r.id = inv.event_registration_id))),
      'note', inv.note,
      'message', inv.message
    ) as came
    from inv
  ),
  identities as (
    select (array_agg(i.provider order by i.created_at, i.id))[1] as first,
           coalesce(jsonb_agg(distinct i.provider), '[]'::jsonb) as linked
      from auth.identities i
     where i.user_id = p_member
  ),
  ins as (
    select count(*) as n,
           min(s.at) as first_at,
           max(s.at) as last_at
      from public.sign_ins s
     where s.user_id = p_member
  ),
  latest as (
    select distinct on (c.surface, c.os, c.browser) c.*
      from public.member_device_checks c
     where c.member_id = p_member
     order by c.surface, c.os, c.browser, c.seen_at desc
  ),
  days as (
    select count(distinct (c.seen_at at time zone 'America/Los_Angeles')::date) as n,
           max(c.seen_at) as last_at
      from public.member_device_checks c
     where c.member_id = p_member
  ),
  app as (
    select max(x.at) as last_at
      from (
        select s.at from private.app_seen s where s.user_id = p_member
        union all
        select d.seen_at from public.member_device_checks d
         where d.member_id = p_member and d.surface = 'app'
      ) x
  ),
  -- Everything that says they were here, to the minute: the daily device check
  -- is only each day's first visit, so a sign-in, an opening of the app, a post
  -- read or written, a message and an event opened count too.
  activity as (
    select c.seen_at as at from public.member_device_checks c where c.member_id = p_member
    union all select s.at from public.sign_ins s where s.user_id = p_member
    union all select a.at from private.app_seen a where a.user_id = p_member
    union all select v.seen_at from public.chat_post_views v where v.member_id = p_member
    union all select p.created_at from public.chat_posts p where p.author_id = p_member
    union all select c.created_at from public.chat_messages c
               where c.author_id = p_member and c.notice is null
    union all select e.last_at from public.event_member_views e where e.member_id = p_member
  ),
  -- Days in Pacific time, as Admin › Stats counts them: today and the 6 or 29 before it.
  recent as (
    select count(distinct x.d) filter (where x.d > x.today - 7) as last7,
           count(distinct x.d) filter (where x.d > x.today - 30) as last30,
           max(x.at) as last_at
      from (select a.at, (a.at at time zone 'America/Los_Angeles')::date as d,
                   (now() at time zone 'America/Los_Angeles')::date as today
              from activity a) x
  ),
  -- The latest version of each way they come: the club's app on iOS or Android,
  -- with its store version (the device check's, or, from a store app built before
  -- checks carried it, a notified device's), and the website as the release it
  -- was built as.
  versions as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'platform', v.platform, 'version', v.version, 'seenAt', v.seen_at
           ) order by v.seen_at desc), '[]'::jsonb) as list
      from (
        select distinct on (k.platform) k.platform, k.version, k.seen_at
          from (
            select case when c.surface <> 'app' then 'web'
                        when c.os = 'Android' then 'android'
                        else 'ios' end as platform,
                   case when c.surface <> 'app' then c.app_built
                        else coalesce(c.app_version, (
                          select s.app_version from public.push_subscriptions s
                           where s.member_id = p_member and s.app_version is not null
                             and s.device = case when c.os = 'Android' then 'android-store-app'
                                                 when c.os = 'iPadOS' then 'ipad-store-app'
                                                 else 'iphone-store-app' end
                           order by s.seen_at desc nulls last limit 1)) end as version,
                   c.seen_at
              from public.member_device_checks c
             where c.member_id = p_member
          ) k
         order by k.platform, k.seen_at desc
      ) v
  ),
  -- The latest the club sent them each way. Pushes name their member from
  -- 20261209120000 on; emails are found by the hash of the address they have now,
  -- as admin_member_emails finds them; texts are the sign-in codes Auth texts to
  -- a number, which it notes on the account as confirmation_sent_at.
  sent as (
    select jsonb_build_object(
      'push', (select jsonb_build_object('at', l.at, 'kind', l.kind, 'outcome', l.outcome)
                 from public.delivery_log l
                where l.channel = 'push' and l.member_id = p_member
                order by l.at desc, l.id desc limit 1),
      'email', (select jsonb_build_object(
                  'at', coalesce((select min(f.at) from public.delivery_log f
                                   where f.channel = 'email' and f.message_id = l.message_id), l.at),
                  'subject', l.kind, 'outcome', l.outcome)
                  from public.delivery_log l
                  join auth.users u on u.id = p_member and u.email is not null
                 where l.channel = 'email'
                   and l.address_hash = encode(sha256(convert_to(lower(trim(u.email::text)), 'UTF8')), 'hex')
                 order by l.at desc, l.id desc limit 1),
      'text', (select jsonb_build_object('at', u.confirmation_sent_at)
                 from auth.users u
                where u.id = p_member and coalesce(u.phone, '') <> ''
                  and u.confirmation_sent_at is not null)
    ) as latest
  ),
  push as (
    select count(*) filter (where p.endpoint like 'apns:%') as app,
           count(*) filter (where p.endpoint not like 'apns:%') as web
      from public.push_subscriptions p
     where p.member_id = p_member
  ),
  did as (
    select jsonb_build_object(
      'postsViewed', (select count(*) from public.chat_post_views v where v.member_id = p_member),
      'questionsAsked', (select count(*) from public.chat_topics t
                          where t.author_id = p_member and t.is_question),
      'questionsAnswered', (select count(distinct t.id)
                              from public.chat_topics t
                              join public.chat_posts p on p.topic_id = t.id
                             where t.is_question and t.author_id is distinct from p_member
                               and p.author_id = p_member and p.removed_at is null),
      'messagesSent', (select count(*) from public.chat_messages c
                        where c.author_id = p_member and c.notice is null and c.removed_at is null),
      'eventsViewed', (select count(*) from public.event_member_views e where e.member_id = p_member),
      'eventsGoing', (select count(*) from public.event_rsvps r
                       where r.member_id = p_member and r.status = 'going'),
      'reviewsWritten', (select count(*) from public.reviews r
                          where r.author_id = p_member and not r.anonymous and r.removed_at is null)
    ) as counts
  )
  select jsonb_build_object(
    'joinedAt', m.created_at,
    'came', (select came from came),
    'askedForInvite', exists (
      select 1 from public.invite_requests r join auth.users u on u.id = p_member
       where r.email::text = lower(u.email::text)),
    'signIns', jsonb_build_object(
      'signedUpWith', identities.first,
      'linked', identities.linked,
      'count', ins.n,
      'firstAt', ins.first_at,
      'lastAt', ins.last_at
    ),
    'devices', coalesce((
      select jsonb_agg(jsonb_build_object(
               'surface', l.surface,
               'browser', l.browser,
               'browserVersion', l.browser_version,
               'os', l.os,
               'screenWidth', l.screen_width,
               'screenHeight', l.screen_height,
               'colorScheme', l.color_scheme,
               'notifications', l.notifications,
               'appBuilt', l.app_built,
               'seenAt', l.seen_at
             ) order by l.seen_at desc)
        from latest l
    ), '[]'::jsonb),
    'appLastSeen', app.last_at,
    'notify', jsonb_build_object('app', push.app, 'web', push.web),
    'activeDays', days.n,
    'lastActive', greatest(recent.last_at, days.last_at, ins.last_at, app.last_at),
    'activeLast7', recent.last7,
    'activeLast30', recent.last30,
    'appVersions', (select list from versions),
    'lastSent', (select latest from sent),
    'recordedSince', (select min(c.seen_at) from public.member_device_checks c),
    'did', (select counts from did)
  ) into result
  from m, identities, ins, days, app, push, recent;

  return result;
end;
$$;

comment on function public.admin_member_story(uuid) is
  'For a member''s page, to the club''s administrators only: how they came to the club (and who made the code they came by, when and how), how they sign in, their devices and the app versions on them, notifications, when they were last active and on how many of the last 7 and 30 days, the latest push, email and text the club sent them, and what they have done. See 20261118150000, 20261118160000, 20261125120000, 20261202000000 and 20261210200000.';

notify pgrst, 'reload schema';
