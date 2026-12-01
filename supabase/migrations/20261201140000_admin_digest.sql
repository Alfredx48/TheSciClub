-- ============================================================================
-- The administrators' Monday email, and alerts (the owner, 2026-11-30)
-- ============================================================================
-- Each morning `admin_digest_send` (pg_cron) calls the admin-digest edge
-- function, which asks `admin_digest_due` what to send. On Mondays, in
-- California, that is last week's numbers against the week before. Any day,
-- it is an alert when something looks wrong: no new accounts for a week after
-- some the weeks before, many more crashes than usual in a day, or far fewer
-- active members than the last four weeks. The same alert is not sent again
-- for three days. Each administrator can turn the email off for themselves in
-- Admin → Stats → Overview, where it is also previewed.
--
-- Counts only, to the club's own administrators, who see them in Stats
-- anyway: no Privacy change. Switched off until the vault has
-- `admin_digest_url`, the edge function's address.
-- ============================================================================

create table public.admin_digest_optouts (
  member_id uuid primary key references public.members (id) on delete cascade
);

create table public.admin_digest_log (
  kind text not null,
  sent_on date not null,
  primary key (kind, sent_on)
);

alter table public.admin_digest_optouts enable row level security;
alter table public.admin_digest_log enable row level security;
revoke all on public.admin_digest_optouts from public, anon, authenticated;
revoke all on public.admin_digest_log from public, anon, authenticated;

-- The numbers and today's alerts. Internal.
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

  select count(*) into crashes_day from public.app_errors e where e.at >= now() - interval '1 day';
  select count(*) / 7.0 into crashes_usual from public.app_errors e
   where e.at >= now() - interval '8 days' and e.at < now() - interval '1 day';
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

-- What Monday's email would say now, and whether I get it.
create or replace function public.admin_digest_preview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return public.admin_digest_numbers() || jsonb_build_object(
    'optedOut', exists (select 1 from public.admin_digest_optouts o where o.member_id = auth.uid()));
end;
$$;

create or replace function public.admin_digest_set(p_on boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  if p_on then
    delete from public.admin_digest_optouts where member_id = auth.uid();
  else
    insert into public.admin_digest_optouts (member_id) values (auth.uid()) on conflict do nothing;
  end if;
end;
$$;

revoke all on function public.admin_digest_preview() from public, anon;
revoke all on function public.admin_digest_set(boolean) from public, anon;
grant execute on function public.admin_digest_preview() to authenticated;
grant execute on function public.admin_digest_set(boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Sending
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'admin_digest_secret') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'admin_digest_secret',
      'Sent by admin_digest_send and checked by admin_digest_due. Never leaves the database.'
    );
  end if;
end;
$$;

-- What to send today, marked as sent. The edge function only.
create or replace function public.admin_digest_due(p_secret text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'America/Los_Angeles')::date;
  numbers jsonb;
  digest boolean;
  fresh jsonb;
begin
  if p_secret is null or p_secret is distinct from (
    select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'admin_digest_secret'
  ) then
    raise exception 'Not the digest.' using errcode = '42501';
  end if;

  numbers := public.admin_digest_numbers();
  digest := extract(isodow from today) = 1
            and not exists (select 1 from public.admin_digest_log l
                             where l.kind = 'digest' and l.sent_on = today);
  select coalesce(jsonb_agg(a), '[]'::jsonb) into fresh
    from jsonb_array_elements(numbers -> 'alerts') a
   where not exists (select 1 from public.admin_digest_log l
                      where l.kind = a ->> 'kind' and l.sent_on > today - 3);

  if digest then
    insert into public.admin_digest_log (kind, sent_on) values ('digest', today);
  end if;
  insert into public.admin_digest_log (kind, sent_on)
  select a ->> 'kind', today from jsonb_array_elements(fresh) a
  on conflict do nothing;

  return numbers || jsonb_build_object(
    'digest', digest,
    'alerts', fresh,
    'recipients', coalesce((
      select jsonb_agg(u.email order by u.email)
        from public.members m
        join auth.users u on u.id = m.id
       where m.is_admin and m.status = 'active' and u.email is not null
         and not exists (select 1 from public.admin_digest_optouts o where o.member_id = m.id)
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_digest_due(text) from public, anon, authenticated;
grant execute on function public.admin_digest_due(text) to service_role;

create or replace function public.admin_digest_send()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target text;
  secret text;
begin
  select s.decrypted_secret into target
    from vault.decrypted_secrets s where s.name = 'admin_digest_url';
  if target is null or target = '' then
    return;  -- switched off
  end if;
  select s.decrypted_secret into secret
    from vault.decrypted_secrets s where s.name = 'admin_digest_secret';
  perform net.http_post(
    url := target,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-digest-secret', secret),
    timeout_milliseconds := 10000
  );
exception when others then
  raise warning 'admin_digest_send: %', sqlerrm;
end;
$$;

revoke all on function public.admin_digest_send() from public, anon, authenticated;

-- Twenty past eight in the morning in California in winter, after the reminders.
do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'admin-digest';
  perform cron.schedule('admin-digest', '20 16 * * *', 'select public.admin_digest_send()');
end;
$$;
