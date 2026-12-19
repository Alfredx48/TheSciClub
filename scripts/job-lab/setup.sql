-- For the disposable, network-disabled log replay clones only. No outbound HTTP.
\set ON_ERROR_STOP on
do $$ begin
  if current_database() <> 'mixa' or to_regclass('lab.mem') is null
     or current_setting('listen_addresses') <> '' or current_setting('cron.launch_active_jobs') <> 'off' then
    raise exception 'Disposable offline replay only';
  end if;
end $$;
create or replace function net.http_get(url text,params jsonb default '{}'::jsonb,headers jsonb default '{}'::jsonb,timeout_milliseconds integer default 5000) returns bigint language sql as 'select 1::bigint';
create or replace function net.http_post(url text,body jsonb default '{}'::jsonb,params jsonb default '{}'::jsonb,headers jsonb default '{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds integer default 5000) returns bigint language sql as 'select 1::bigint';
