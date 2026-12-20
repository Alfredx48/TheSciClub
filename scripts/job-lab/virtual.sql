-- Lab only. Simulate clocks for the Pacific send gates, dispatch and notification query.
-- The retention and report functions keep their original fixture clock.
\set ON_ERROR_STOP on
do $$
declare f record;
begin
  if current_database() <> 'mixa' or to_regclass('lab.mem') is null or current_setting('listen_addresses') <> ''
     or current_setting('cron.launch_active_jobs') <> 'off' then raise exception 'Disposable offline replay only'; end if;
  for f in select pg_get_functiondef(oid) body from pg_proc
    where proname in ('event_and_seasonal_reminders','waiting_emails_send','push_important_reminders','notification_emails_send')
      and pronamespace in ('public'::regnamespace,'private'::regnamespace)
  loop
    if f.body like '%lab.job_clock%' then raise exception 'Clock already installed'; end if;
    execute replace(replace(replace(f.body,'private.notification_emails_due()', 'private.notification_emails_due(now())'),
                 'private.notification_texts_due()', 'private.notification_texts_due(now())'),
            'now()', 'coalesce(nullif(current_setting(''lab.job_clock'',true),'''')::timestamptz,now())');
  end loop;
end $$;
