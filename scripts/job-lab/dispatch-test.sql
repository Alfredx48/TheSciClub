-- Same fixture and clocks as accept.py. Count the HTTP boundary without sending.
\set ON_ERROR_STOP on
begin;
do $$ begin
  if current_database() <> 'mixa' or to_regclass('lab.mem') is null or current_setting('listen_addresses') <> ''
     or current_setting('cron.launch_active_jobs') <> 'off' then raise exception 'Offline only'; end if;
end $$;
create temp table requests (kind text);
create or replace function net.http_post(url text, body jsonb default '{}'::jsonb,
    params jsonb default '{}'::jsonb, headers jsonb default '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds integer default 5000) returns bigint language plpgsql as $$
begin
  insert into pg_temp.requests values (body->>'event');
  return 1;
end $$;
grant select, insert on requests to postgres;
set local role postgres;
do $$
declare t text; started timestamptz; ms numeric; prior bigint; expected boolean;
begin
  foreach t in array array['2026-12-19 17:00Z','2026-07-13 16:00Z','2026-12-19 08:05Z','2026-12-19 22:00Z'] loop
    perform set_config('lab.job_clock', t, true);
    -- Compare the dispatch decision with the full eligibility queries,
    -- including when the bounded delivery probe finds no candidate.
    select exists (
      select from private.notification_emails_due(t::timestamptz) d
        join public.notifications n on n.id = any(d.ids)
       where n.created_at > t::timestamptz - interval '3 days'
    ) or exists (
      select from private.notification_texts_due(t::timestamptz) d
        join public.notifications n on n.id = any(d.ids)
       where n.created_at > t::timestamptz - interval '3 days'
    ) into expected;
    select count(*) into prior from requests where kind='notification_email';
    for i in 1..5 loop
      started := clock_timestamp();
      perform public.notification_emails_send();
      ms := extract(epoch from clock_timestamp()-started)*1000;
      if (select count(*) from requests where kind='notification_email') <> prior + i * expected::int then
        raise exception 'Dispatch differs from full eligibility at %', t;
      end if;
      raise notice 'clock %, n %, ms %',t,i,ms;
    end loop;
  end loop;
end $$;
reset role;
select kind,count(*) from requests group by kind;
rollback;
