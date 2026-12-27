-- Undo 20261227110000_a_failed_member_journey_can_tell_one_administrator.sql:
-- every administrator is told, as 20261122090000 left it.

create or replace function public.push_admin_alert_owed(p_secret text, p_key jsonb)
returns table (endpoint text, p256dh text, auth text, kind text, actor_name text, body text,
               photo_count integer, subject text, detail text, url text, tag text, badge integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_secret is null or p_secret is distinct from (
    select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_notify_secret'
  ) then
    raise exception 'Not the notification trigger.' using errcode = '42501';
  end if;
  return query
    select s.endpoint, s.p256dh, s.auth, 'admin_alert'::text, null::text,
           left(p_key ->> 'text', 300), 0, null::text, p_key ->> 'kind',
           'https://admin.thesciclub.com/'::text, 'admin-alert:' || coalesce(p_key ->> 'kind', ''),
           null::integer
      from public.members m
      join public.push_subscriptions s on s.member_id = m.id
     where m.is_admin and m.status = 'active';
end;
$$;

alter table private.watch_settings drop column journey_alert_member;
