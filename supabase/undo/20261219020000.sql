-- Restore the prior commands and cadence only for untouched guarded jobs.
do $$
declare
  j record;
  original text;
  guarded text;
begin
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
        ('snapshot-query-stats','private.snapshot_query_stats','3-59/15','11-59/15','*','*'),
        ('push-important-reminders','public.push_important_reminders','*/15','*/15','*','0-3,16-23'),
        ('waiting-emails','public.waiting_emails_send','20','20','*','0-2,16-23'),
        ('event-notices-auto','private.event_notices_auto','3-59/5','3-59/5','*','*'),
        ('watch-the-app','private.watch_the_app','4-59/5','4-59/5','*','*'),
        ('push-event-reminders','public.push_event_reminders','*/5','*/5','*','*'),
        ('link-preview-retry','public.link_preview_retry','1-59/5','1-59/5','*','*'),
        ('push-daily','public.push_daily','0','0','16','16'),
        ('profile-reminders','public.profile_reminders_notify','10','10','16','16'),
        ('refresh-wheelies','private.refresh_wheelies','5','5','8','8')
      ) v(label, fn, before_phase, after_phase, old_hour, new_hour)
      join cron.job c on c.jobname = v.label and split_part(c.schedule, ' ', 1) = v.after_phase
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
    if j.command = guarded and j.schedule = j.after_phase || ' ' || j.new_hour || ' * * *' then
      perform cron.alter_job(j.jobid, schedule => j.before_phase || ' ' || j.old_hour || ' * * *',
                             command => original);
      raise notice 'Updated schedule guard for %', j.label;
    else
      raise notice 'Skipped custom command or schedule for %', j.label;
    end if;
  end loop;
  -- Job commands are strings with no catalog dependency on their helpers.
  if exists (select from cron.job where command like '%private.scheduled_turn(%'
              or command like '%private.event_and_seasonal_reminders(%'
              or command like '%private.seasonal_slot(%') then
    raise exception 'Restore custom guarded commands before undoing the schedule';
  end if;
  -- Keep the drops in the same transaction even in an autocommit client.
  drop function private.scheduled_turn();
  drop function private.event_and_seasonal_reminders();
  drop function private.seasonal_slot(timestamptz);
end;
$$;
