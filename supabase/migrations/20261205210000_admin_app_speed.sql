-- ============================================================================
-- App speed: the admin site's first Stats tab
-- ============================================================================
-- The owner, 2026-12-05: Stats becomes its own area on the admin site, first,
-- and its first tab, App speed, draws three charts for the whole app and for
-- each of its sections, from the request logs the club already keeps
-- (public.request_log, 20261122040000): traffic, delay, and members.
--
-- The logs say nothing about taps, so a tap or page opening (an "action") is
-- worked out here: one sign-in session's requests belong to one action while
-- each arrives within a second of everything before it having answered. A
-- request that starts more than a second after the last answer starts the
-- next action. Requests the app makes on its own, not for something the
-- member did, are left out (the heartbeat, speed samples, push bookkeeping,
-- sign-in refreshes, live updates), and so are requests with no sign-in
-- session (the server's own, and visitors who are not signed in).
--
-- An action's delay is the server's part of it: from its first request
-- arriving to its last answer leaving. The member's connection and the
-- phone's drawing are not in the logs, so what a member felt is longer.
--
-- An action belongs to the section most of its telling requests belong to
-- (private.app_speed_sections). That list was made from a week of the app's
-- page speed samples, which say which screen asked: a request is telling
-- when at least 3 in 4 of its samples came from one section. Actions with no
-- telling request count for the whole app only.
--
-- admin_app_speed(p_span): 'hour' is the last 60 minutes copied, by minute
-- (the logs are copied every 30 minutes); '48h' is the last 48 hours, by
-- hour; '7d' is the last 7 days in Pacific time, by day (the logs keep 7).
--
--   { "span": "hour", "unit": "minute", "from": <first bucket>,
--     "through": <last request copied>, "buckets": 60,
--     "sections": { "all": [[actions, rpcs per action, median ms, average ms,
--                            90th percentile ms, worst ms, sessions], ...],
--                   "home": [...], ... } }
--
-- Every bucket is there, empty ones as nulls. Whoever reads the admin site
-- (public.sees_admin_site). Undo: supabase/undo/20261205210000.sql.
-- ============================================================================

create table private.app_speed_sections (
  endpoint text primary key,
  section text not null
    check (section in ('home', 'peers', 'chats', 'events', 'me', 'notifications', 'wheelies'))
);
comment on table private.app_speed_sections is
  'Which section of the app asks for an endpoint, for Admin › Stats › App speed. 20261205210000.';

insert into private.app_speed_sections (endpoint, section) values
  ('rpc:chat_mark_thread_read_through', 'chats'),
  ('rpc:chat_mark_topic_read_through', 'chats'),
  ('rpc:chat_my_threads', 'chats'),
  ('rpc:chat_set_reaction', 'chats'),
  ('rpc:chat_shared_posts', 'chats'),
  ('rpc:chat_thread_important', 'chats'),
  ('rpc:chat_topic_for', 'chats'),
  ('rpc:chat_topic_opening_posts', 'chats'),
  ('rpc:chat_topic_viewed_by_me', 'chats'),
  ('rpc:chat_topics_ranked', 'chats'),
  ('rpc:notifications_mark_read', 'chats'),
  ('rpc:notifications_mark_read_by_tag', 'chats'),
  ('table:chat_edits', 'chats'),
  ('table:chat_message_reactions', 'chats'),
  ('table:chat_messages', 'chats'),
  ('table:chat_posts', 'chats'),
  ('table:chat_reports', 'chats'),
  ('table:chat_room_mutes', 'chats'),
  ('table:chat_room_stats', 'chats'),
  ('table:chat_thread_members', 'chats'),
  ('table:chat_thread_mention_only', 'chats'),
  ('table:chat_thread_mutes', 'chats'),
  ('table:chat_topic_mutes', 'chats'),
  ('table:chat_topic_reads', 'chats'),
  ('table:chat_topics', 'chats'),
  ('table:member_blocks', 'chats'),
  ('rpc:event_invitation_emails', 'events'),
  ('rpc:event_view_stats', 'events'),
  ('rpc:event_visibility', 'events'),
  ('rpc:events_within_miles', 'events'),
  ('rpc:my_event_declined', 'events'),
  ('rpc:organization_member_count', 'events'),
  ('rpc:organization_member_list', 'events'),
  ('rpc:public_event', 'events'),
  ('rpc:record_event_view', 'events'),
  ('rpc:review_options', 'events'),
  ('rpc:reviews_for', 'events'),
  ('table:event_attendees', 'events'),
  ('table:event_cohosts', 'events'),
  ('table:organization_grants', 'events'),
  ('table:organization_members', 'events'),
  ('rpc:chat_mark_posts_seen', 'home'),
  ('rpc:chat_post_view_counts', 'home'),
  ('rpc:event_by_short_link', 'home'),
  ('rpc:home_feed', 'home'),
  ('rpc:my_survey', 'home'),
  ('auth:passkeys', 'me'),
  ('auth:user', 'me'),
  ('rpc:i_am_partner', 'me'),
  ('rpc:my_anonymous_strikes', 'me'),
  ('rpc:my_invite_permissions', 'me'),
  ('rpc:my_mentor_organizations', 'me'),
  ('rpc:my_push_pause', 'me'),
  ('rpc:my_sms_consent', 'me'),
  ('table:member_strike_pauses', 'me'),
  ('table:member_strikes', 'me'),
  ('table:push_muted_kinds', 'me'),
  ('rpc:chat_my_important', 'notifications'),
  ('rpc:my_notifications', 'notifications'),
  ('rpc:my_waiting_notifications', 'notifications'),
  ('rpc:notifications_mark_seen', 'notifications'),
  ('rpc:admin_member_answered', 'peers'),
  ('rpc:admin_member_asks', 'peers'),
  ('rpc:admin_member_email', 'peers'),
  ('rpc:admin_member_share_join', 'peers'),
  ('rpc:admin_member_story', 'peers'),
  ('rpc:map_events', 'peers'),
  ('rpc:map_home', 'peers'),
  ('rpc:map_organizations', 'peers'),
  ('rpc:map_peer_cities', 'peers'),
  ('rpc:member_family', 'peers'),
  ('rpc:share_link', 'peers'),
  ('table:browse_members', 'peers'),
  ('rpc:member_wheelie_points', 'wheelies'),
  ('table:member_wheelies', 'wheelies');

create or replace function public.admin_app_speed(p_span text default 'hour')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  span text := coalesce(p_span, 'hour');
  unit text;
  through timestamptz;
  t0 timestamptz;
  t1 timestamptz;
  slots integer;
  zone constant text := 'America/Los_Angeles';
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read the request logs.' using errcode = '42501';
  end if;
  if span not in ('hour', '48h', '7d') then
    raise exception 'The span is hour, 48h or 7d.' using errcode = '22023';
  end if;

  select max(r.at) into through from public.request_log r;
  if span = 'hour' then
    unit := 'minute';
    slots := 60;
    t1 := date_trunc('minute', coalesce(through, now())) + interval '1 minute';
    t0 := t1 - interval '60 minutes';
  elsif span = '48h' then
    unit := 'hour';
    slots := 48;
    t1 := date_trunc('hour', now()) + interval '1 hour';
    t0 := t1 - interval '48 hours';
  else
    unit := 'day';
    slots := 7;
    t1 := (date_trunc('day', now() at time zone zone) + interval '1 day') at time zone zone;
    t0 := (date_trunc('day', now() at time zone zone) - interval '6 days') at time zone zone;
  end if;

  return (
    with r as (
      -- A minute before the window too, so an action that began just
      -- before it is not cut in two.
      select l.id, l.visit, l.at, l.at + make_interval(secs => coalesce(l.ms, 0) / 1000.0) as done,
             l.endpoint
        from public.request_log l
       where l.at >= t0 - interval '1 minute' and l.at < t1
         and l.visit is not null
         and l.device is distinct from 'server'
         and l.endpoint not in (
           'rpc:note_here', 'rpc:note_active_day', 'rpc:note_in_the_app', 'rpc:note_device',
           'rpc:note_my_push_device', 'rpc:log_page_speed', 'rpc:log_push_deliveries',
           'rpc:push_owed', 'rpc:store_request_logs', 'rpc:admin_app_speed',
           'auth:token', 'realtime')
    ),
    marked as (
      select r.*,
             case when r.at > coalesce(
                    max(r.done) over (partition by r.visit order by r.at, r.id
                                      rows between unbounded preceding and 1 preceding),
                    '-infinity'::timestamptz) + interval '1 second'
                  then 1 else 0 end as starts
        from r
    ),
    numbered as (
      select m.*, sum(m.starts) over (partition by m.visit order by m.at, m.id) as action
        from marked m
    ),
    actions as (
      select n.visit,
             min(n.at) as started,
             count(*) as rpcs,
             extract(epoch from max(n.done) - min(n.at)) * 1000 as ms,
             mode() within group (order by s.section) as section
        from numbered n
        left join private.app_speed_sections s on s.endpoint = n.endpoint
       group by n.visit, n.action
    ),
    placed as (
      select a.*,
             case when unit = 'day'
                  then (a.started at time zone zone)::date - (t0 at time zone zone)::date
                  else floor(extract(epoch from a.started - t0)
                             / (case unit when 'minute' then 60 else 3600 end))::integer
             end as slot
        from actions a
       where a.started >= t0 and a.started < t1
    ),
    sums as (
      select coalesce(p.section, 'all') as section, p.slot,
             jsonb_build_array(
               count(*),
               round(avg(p.rpcs), 1),
               round(percentile_cont(0.5) within group (order by p.ms)),
               round(avg(p.ms)),
               round(percentile_cont(0.9) within group (order by p.ms)),
               round(max(p.ms)),
               count(distinct p.visit)) as v
        from placed p
       group by grouping sets ((p.section, p.slot), (p.slot))
      having grouping(p.section) = 1 or p.section is not null
    ),
    series as (
      select k.section,
             jsonb_agg(coalesce(s.v, 'null'::jsonb) order by g.slot) as points
        from (values ('all'), ('home'), ('peers'), ('chats'), ('events'), ('me'),
                     ('notifications'), ('wheelies')) as k(section)
       cross join generate_series(0, slots - 1) as g(slot)
        left join sums s on s.section = k.section and s.slot = g.slot
       group by k.section
    )
    select jsonb_build_object(
      'span', span,
      'unit', unit,
      'from', t0,
      'through', through,
      'buckets', slots,
      'sections', (select jsonb_object_agg(series.section, series.points) from series))
  );
end;
$$;

revoke all on function public.admin_app_speed(text) from public, anon;
grant execute on function public.admin_app_speed(text) to authenticated;
