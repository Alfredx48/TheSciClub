-- ============================================================================
-- The iPhone app can turn notifications on again
-- ============================================================================
-- 20261123020000 gave push_subscriptions a `device` column, the name of
-- push_subscribe_app's own variable, so `where endpoint = device` became
-- ambiguous (42702) and every call failed: no iPhone saved a token after
-- 2026-11-21. The variable is renamed; nothing else changes.
-- ============================================================================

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
  app_endpoint text;
begin
  if not public.is_active_member() then
    raise exception 'Notifications cannot be turned on while your membership is paused.';
  end if;

  if app_environment is null or app_environment not in ('production', 'sandbox')
     or app_token is null or lower(app_token) !~ '^[0-9a-f]{64,200}$' then
    raise exception 'This iPhone sent a token the club could not use.';
  end if;

  app_endpoint := 'apns:' || app_environment || ':' || lower(app_token);

  -- Whoever held this iPhone before, it is the caller's now.
  delete from public.push_subscriptions s where s.endpoint = app_endpoint;

  insert into public.push_subscriptions (endpoint, member_id, p256dh, auth, user_agent, created_at)
  values (app_endpoint, auth.uid(), null, null, left(app_user_agent, 512), clock_timestamp());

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
