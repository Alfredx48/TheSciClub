-- Errors the app showed a member (a photo that could not be added, a message
-- not sent) are counted in public.app_errors too, as kind 'shown', for Admin ›
-- Errors (the owner, 2026-12-04). They are not crashes: the Monday digest's
-- "many more crashes than usual" alert leaves them out. Nothing else changes;
-- the table and log_app_errors already take any kind.

create or replace function public.admin_digest_numbers()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  zone constant text := 'America/Los_Angeles';
  this_week timestamptz := date_trunc('week', now() at time zone zone) at time zone zone;
  last_week timestamptz := this_week - interval '7 days';
  week_before timestamptz := this_week - interval '14 days';
  activity_now integer;
  activity_usual numeric;
  crashes_day integer;
  crashes_usual numeric;
  alerts jsonb := '[]'::jsonb;
  counts jsonb;
begin
  with a as (
    select x.who, x.at, x.kind from public.experiment_activity() x
     where x.at >= now() - interval '35 days' or x.at >= week_before
  ),
  span as (
    select * from (values ('last', last_week, this_week), ('before', week_before, last_week)) v(name, lo, hi)
  )
  select jsonb_object_agg(s.name, jsonb_build_object(
           'accounts', (select count(*) from auth.users u where u.created_at >= s.lo and u.created_at < s.hi),
           'members', (select count(*) from public.members m
                        where m.created_at >= s.lo and m.created_at < s.hi and m.type <> 'organization'),
           'active', (select count(distinct a.who) from a where a.at >= s.lo and a.at < s.hi),
           'posts', (select count(*) from a where a.kind = 'wrote' and a.at >= s.lo and a.at < s.hi),
           'rsvps', (select count(*) from a where a.kind = 'rsvp' and a.at >= s.lo and a.at < s.hi),
           'checkIns', (select count(*) from a where a.kind = 'checked_in' and a.at >= s.lo and a.at < s.hi),
           'surveyAnswers', (select count(*) from public.survey_answers v
                              where v.answered_on >= (s.lo at time zone zone)::date
                                and v.answered_on < (s.hi at time zone zone)::date)
         ))
    into counts
    from span s;

  -- Alerts, from the last 7 days or 24 hours against what was usual.
  if not exists (select 1 from auth.users u where u.created_at >= now() - interval '7 days')
     and exists (select 1 from auth.users u
                  where u.created_at >= now() - interval '35 days'
                    and u.created_at < now() - interval '7 days') then
    alerts := alerts || jsonb_build_object('kind', 'no_signups',
      'text', 'Nobody has made an account in the last 7 days, after some in the four weeks before.');
  end if;

  select count(*) into crashes_day from public.app_errors e
   where e.at >= now() - interval '1 day' and e.kind <> 'shown';
  select count(*) / 7.0 into crashes_usual from public.app_errors e
   where e.at >= now() - interval '8 days' and e.at < now() - interval '1 day' and e.kind <> 'shown';
  if crashes_day >= 20 and crashes_day > 3 * crashes_usual then
    alerts := alerts || jsonb_build_object('kind', 'crashes',
      'text', format('%s crashes in the last 24 hours, against about %s a day the week before. See Crashes on the admin site.',
                     crashes_day, round(crashes_usual)));
  end if;

  select count(distinct x.who) into activity_now from public.experiment_activity() x
   where x.at >= now() - interval '7 days';
  select coalesce(avg(n), 0) into activity_usual from (
    select count(distinct x.who) as n from public.experiment_activity() x
     where x.at >= now() - interval '35 days' and x.at < now() - interval '7 days'
     group by floor(extract(epoch from now() - x.at) / 604800)
  ) w;
  if activity_usual >= 5 and activity_now < 0.6 * activity_usual then
    alerts := alerts || jsonb_build_object('kind', 'activity_drop',
      'text', format('%s members were active in the last 7 days, against about %s a week the four weeks before.',
                     activity_now, round(activity_usual)));
  end if;

  return jsonb_build_object(
    'weekOf', (last_week at time zone zone)::date,
    'last', counts -> 'last',
    'before', counts -> 'before',
    'alerts', alerts
  );
end;
$$;

revoke all on function public.admin_digest_numbers() from public, anon, authenticated;
