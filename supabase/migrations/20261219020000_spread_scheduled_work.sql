-- Wait briefly for ordinary contention. A wedged maintenance transaction must
-- never cancel a reminder or hold a connection indefinitely. Count and review
-- every timeout as a possible overlap, never as a successful serialization.
create or replace function private.scheduled_turn()
returns void language plpgsql volatile
set search_path = ''
set lock_timeout = '3000ms'
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(634123, 1902);
exception when lock_not_available then
  raise warning 'Scheduled work exceeded the 3000 ms wait budget, proceeding independently';
end
$$;
revoke all on function private.scheduled_turn() from public, anon, authenticated, service_role;

-- UTC slots common to winter and summer stay independent. Only the five
-- seasonal slots piggyback on an existing five-minute event check. Resolve
-- the slot when starting, before waiting. No calendar-changing cron job.
create or replace function private.seasonal_slot(t timestamptz)
returns text language sql stable set search_path = '' as $$
  select case
    when utc_hour in (4,15) and local_hour between 8 and 20 and slot in (0,3,6,9)
      then 'push-important-reminders'
    when utc_hour in (3,15) and local_hour between 8 and 19 and slot = 4
      then 'waiting-emails'
  end
  from (select extract(hour from t at time zone 'UTC') as utc_hour,
               extract(hour from t at time zone 'America/Los_Angeles') as local_hour,
               floor(extract(minute from t at time zone 'UTC')/5) as slot) s
$$;
revoke all on function private.seasonal_slot(timestamptz) from public, anon, authenticated, service_role;

create or replace function private.event_and_seasonal_reminders()
returns void language plpgsql set search_path = '' as $$
declare
  extra text := private.seasonal_slot(now());
begin
  -- Keep the normal error path for the ordinary five-minute check.
  if extra is null or not exists (
    select from cron.job j where j.jobname = extra and j.active
      and (j.jobname, j.schedule, j.command) in (
        ('push-important-reminders','*/15 0-3,16-23 * * *', 'select public.push_important_reminders() from private.scheduled_turn()'),
        ('waiting-emails','20 0-2,16-23 * * *', 'select public.waiting_emails_send() from private.scheduled_turn()')
      )
  ) then
    perform public.push_event_reminders();
    return;
  end if;
  begin
    perform public.push_event_reminders();
  exception when others then
    raise warning 'Event reminder check failed (%)', sqlstate;
  end;
  begin
    if extra = 'waiting-emails' then
      perform public.waiting_emails_send();
    else
      perform public.push_important_reminders();
    end if;
  exception when others then
    raise warning 'Seasonal check % failed (%)', extra, sqlstate;
  end;
end $$;
revoke all on function private.event_and_seasonal_reminders() from public, anon, authenticated, service_role;

-- Apply after 20261219010000. No worker deploy. Undo: supabase/undo/20261219020000.sql
-- Keep manually paused jobs paused, and leave absent or custom jobs alone.
-- The UTC hours cover both Pacific offsets. SQL still decides local quiet hours.
-- Keep member delivery slots fixed. Move snapshots away from email and Wheelies away from events.
-- Queue ordinary contention, then prefer delivery if the wait budget expires.
-- History and nightly counting claim the same row before doing Wheelie work.
do $$
declare
  j record;
  original text;
  guarded text;
begin
  -- Never narrow the UTC schedule without a working five-minute host.
  if not exists (select from cron.job where jobname='push-event-reminders' and active
     and schedule='*/5 * * * *' and command in ('select public.push_event_reminders()',
       'select private.event_and_seasonal_reminders() from private.scheduled_turn()')) then
    raise exception 'Review the event reminder schedule before installing seasonal slots';
  end if;
  for j in
    select c.jobid, c.command, c.schedule, v.*
      from (values
        ('sign-in-secret-reminder','public.sign_in_secret_remind','10','10','16','16'),
        ('lift-strike-pauses','private.lift_strike_pauses','7','7','*','*'),
        ('grant-open-notify','public.grant_windows_notify','5','5','16','16'),
        ('admin-digest','public.admin_digest_send','20','20','16','16'),
        ('event-change-emails','public.event_change_emails_send','2-59/5','2-59/5','*','*'),
        ('keep-app-speed-days','private.keep_app_speed_days','47','47','*','*'),
        ('record-wheelie-winners','private.record_wheelie_winners','7','7','*','*'),
        ('tidy-request-logs','private.tidy_request_logs','17','17','*','*'),
        ('notification-emails','public.notification_emails_send','1-59/15','1-59/15','*','*'),
        ('watch-the-app','private.watch_the_app','4-59/15','4-59/15','*','*'),
        ('notification-emails','public.notification_emails_send','1-59/5','1-59/5','*','*'),
        ('snapshot-query-stats','private.snapshot_query_stats','3-59/15','12-59/15','*','*'),
        ('push-important-reminders','public.push_important_reminders','*/15','*/15','*','0-3,16-23'),
        ('waiting-emails','public.waiting_emails_send','20','20','*','0-2,16-23'),
        ('event-notices-auto','private.event_notices_auto','3-59/5','3-59/5','*','*'),
        ('watch-the-app','private.watch_the_app','4-59/5','4-59/5','*','*'),
        ('push-event-reminders','public.push_event_reminders','*/5','*/5','*','*'),
        ('link-preview-retry','public.link_preview_retry','1-59/5','1-59/5','*','*'),
        ('push-daily','public.push_daily','0','0','16','16'),
        ('profile-reminders','public.profile_reminders_notify','10','10','16','16'),
        ('refresh-wheelies','private.refresh_wheelies','5','4','8','8')
      ) v(label, fn, before_phase, after_phase, old_hour, new_hour)
      join cron.job c on c.jobname = v.label and split_part(c.schedule, ' ', 1) = v.before_phase
  loop
    original := 'select ' || j.fn || '()';
    guarded := original || ' from private.scheduled_turn()';
    if j.label = 'push-event-reminders' then
      guarded := 'select private.event_and_seasonal_reminders() from private.scheduled_turn()';
    end if;
    if j.label = 'refresh-wheelies' then
      guarded := 'with turn as materialized (select private.scheduled_turn()),
                  claimed as (update private.wheelies_counted set at = now() from turn
                    where at < now() - interval ''5 minutes'' returning 1)
                  select private.refresh_wheelies() from claimed';
    end if;
    if coalesce(current_setting('cron.timezone',true), 'GMT') not in ('UTC','GMT','Etc/UTC') then
      j.new_hour := j.old_hour;
    end if;
    if j.command = original and j.schedule = j.before_phase || ' ' || j.old_hour || ' * * *' then
      perform cron.alter_job(j.jobid, schedule => j.after_phase || ' ' || j.new_hour || ' * * *',
                             command => guarded);
      raise notice 'Updated schedule guard for %', j.label;
    else
      raise notice 'Skipped custom command or schedule for %', j.label;
    end if;
  end loop;
end;
$$;
