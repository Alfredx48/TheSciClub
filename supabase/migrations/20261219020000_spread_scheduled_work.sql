-- Apply after 20261219010000. No worker deploy. Undo: supabase/undo/20261219020000.sql
-- Keep manually paused jobs paused, and leave absent or custom jobs alone.
-- The UTC hours cover both Pacific offsets. SQL still decides local quiet hours.
-- Move email away from the fixed link retry window and stats away from notices.
-- Serialize the costly SQL bodies even if a run starts late. No skipped slots.
-- History and nightly counting claim the same row before doing Wheelie work.
do $$
declare
  j record;
  original text;
  guarded text;
begin
  for j in
    select c.jobid, c.command, c.schedule, v.*
      from (values
        ('event-change-emails','public.event_change_emails_send','2-59/5','2-59/5','*','*'),
        ('keep-app-speed-days','private.keep_app_speed_days','47','47','*','*'),
        ('record-wheelie-winners','private.record_wheelie_winners','7','7','*','*'),
        ('tidy-request-logs','private.tidy_request_logs','17','17','*','*'),
        ('notification-emails','public.notification_emails_send','1-59/15','2-59/15','*','*'),
        ('watch-the-app','private.watch_the_app','4-59/15','4-59/15','*','*'),
        ('notification-emails','public.notification_emails_send','1-59/5','2-59/5','*','*'),
        ('snapshot-query-stats','private.snapshot_query_stats','3-59/15','11-59/15','*','*'),
        ('push-important-reminders','public.push_important_reminders','*/15','*/15','*','0-4,15-23'),
        ('waiting-emails','public.waiting_emails_send','20','20','*','0-3,15-23'),
        ('event-notices-auto','private.event_notices_auto','3-59/5','3-59/5','*','*'),
        ('watch-the-app','private.watch_the_app','4-59/5','4-59/5','*','*'),
        ('push-event-reminders','public.push_event_reminders','*/5','*/5','*','*'),
        ('link-preview-retry','public.link_preview_retry','1-59/5','1-59/5','*','*'),
        ('push-daily','public.push_daily','0','0','16','16'),
        ('profile-reminders','public.profile_reminders_notify','10','10','16','16'),
        ('refresh-wheelies','private.refresh_wheelies','5','5','8','8')
      ) v(label, fn, before_phase, after_phase, old_hour, new_hour)
      join cron.job c on c.jobname = v.label and split_part(c.schedule, ' ', 1) = v.before_phase
  loop
    original := 'select ' || j.fn || '()';
    guarded := original || ' from pg_catalog.pg_advisory_xact_lock(634123, 1902)';
    if j.label = 'refresh-wheelies' then
      guarded := 'with claimed as (update private.wheelies_counted set at = now()
                    where at < now() - interval ''5 minutes'' returning 1)
                  select private.refresh_wheelies() from claimed,
                    pg_catalog.pg_advisory_xact_lock(634123, 1902)';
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
