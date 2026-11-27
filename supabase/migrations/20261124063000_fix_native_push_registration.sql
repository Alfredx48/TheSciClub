-- The push device telemetry migration added a device column to push_subscriptions.
-- Use a distinct local name for the endpoint in each registration function.
create or replace function public.push_subscribe_fcm(
  app_token text,
  app_installation uuid,
  app_user_agent text default null
)
returns void
language plpgsql
security definer
volatile
set search_path = ''
as $$
declare
  v_endpoint text;
  member uuid := auth.uid();
begin
  if public.is_active_member() is not true then
    raise exception 'Notifications cannot be turned on while your membership is paused.';
  end if;
  if app_installation is null or app_token is null or length(app_token) > 1020
     or app_token !~ '^[A-Za-z0-9_:-]+$' then
    raise exception 'This phone sent a token the club could not use.';
  end if;

  v_endpoint := 'fcm:' || app_token;
  -- Serialize token rotation and account changes on this installation.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(app_installation::text, 0));
  delete from public.push_subscriptions where fcm_installation = app_installation and endpoint <> v_endpoint;

  insert into public.push_subscriptions (endpoint, member_id, fcm_installation, user_agent, created_at)
  values (v_endpoint, member, app_installation, left(app_user_agent, 512), clock_timestamp())
  on conflict (endpoint) do update set
    member_id = excluded.member_id,
    fcm_installation = excluded.fcm_installation,
    user_agent = excluded.user_agent,
    created_at = excluded.created_at;

  delete from public.push_subscriptions s
   where s.member_id = member and s.fcm_installation is not null
     and s.endpoint not in (
       select k.endpoint from public.push_subscriptions k
        where k.member_id = member and k.fcm_installation is not null
        order by k.created_at desc, k.endpoint
        limit 10
     );
end;
$$;

create or replace function public.push_subscribe_app(
  app_token text,
  app_environment text,
  app_user_agent text default null
)
returns void
language plpgsql
security definer
volatile
set search_path = ''
as $$
declare
  v_endpoint text;
begin
  if not public.is_active_member() then
    raise exception 'Notifications cannot be turned on while your membership is paused.';
  end if;

  if app_environment is null or app_environment not in ('production', 'sandbox')
     or app_token is null or lower(app_token) !~ '^[0-9a-f]{64,200}$' then
    raise exception 'This iPhone sent a token the club could not use.';
  end if;

  v_endpoint := 'apns:' || app_environment || ':' || lower(app_token);

  -- Whoever held this iPhone before, it is the caller's now.
  delete from public.push_subscriptions where endpoint = v_endpoint;

  insert into public.push_subscriptions (endpoint, member_id, p256dh, auth, user_agent, created_at)
  values (v_endpoint, auth.uid(), null, null, left(app_user_agent, 512), clock_timestamp());

  delete from public.push_subscriptions s
   where s.member_id = auth.uid()
     and s.endpoint like 'apns:%'
     and s.endpoint not in (
       select k.endpoint from public.push_subscriptions k
        where k.member_id = auth.uid() and k.endpoint like 'apns:%'
        order by k.created_at desc, k.endpoint
        limit 10
     );
end;
$$;
