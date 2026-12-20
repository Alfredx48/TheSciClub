\set ON_ERROR_STOP on
begin;
do $$ begin
  if current_database() <> 'mixa' or to_regclass('lab.mem') is null or current_setting('listen_addresses') <> ''
     or current_setting('cron.launch_active_jobs') <> 'off' then raise exception 'Offline only'; end if;
end $$;
create or replace function net.http_post(url text,body jsonb default '{}'::jsonb,params jsonb default '{}'::jsonb,
    headers jsonb default '{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds integer default 5000)
returns bigint language plpgsql as $$
begin
  perform set_config('lab.http',coalesce(body->>'event','post'),true);
  return 1;
end $$;
create or replace view vault.decrypted_secrets as
  select id,name,description,secret,'offline'::text collate "C" as decrypted_secret,key_id,nonce,created_at,updated_at from vault.secrets
  union all
  select id,'push_notify_url',description,secret,'offline'::text collate "C",key_id,nonce,created_at,updated_at
    from vault.secrets where name='push_notify_secret' and not exists (select from vault.secrets where name='push_notify_url');
commit;
