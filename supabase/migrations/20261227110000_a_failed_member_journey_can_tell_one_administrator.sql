-- ============================================================================
-- A failed member journey can tell one administrator
-- ============================================================================
-- Its pushes (20261224230000) went to every administrator. Where
-- private.watch_settings.journey_alert_member names one, they go to that
-- person's devices alone. Every administrator is told, as before, while nobody
-- is named, or when who is named is no longer an active administrator or has no
-- device to tell. The app being down and server errors still go to them all.
--
-- To name one, on the project itself and never in this repository:
--   update private.watch_settings set journey_alert_member = '<member id>';
--
-- Undo: supabase/undo/20261227110000.sql
-- ============================================================================

alter table private.watch_settings
  add column journey_alert_member uuid references public.members (id) on delete set null;

create or replace function public.push_admin_alert_owed(p_secret text, p_key jsonb)
returns table (endpoint text, p256dh text, auth text, kind text, actor_name text, body text,
               photo_count integer, subject text, detail text, url text, tag text, badge integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  only_member uuid;
begin
  if p_secret is null or p_secret is distinct from (
    select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_notify_secret'
  ) then
    raise exception 'Not the notification trigger.' using errcode = '42501';
  end if;
  if p_key ->> 'kind' = 'journey_failed' then
    select w.journey_alert_member into only_member
      from private.watch_settings w
      join public.members m on m.id = w.journey_alert_member
     where m.is_admin and m.status = 'active'
       and exists (select from public.push_subscriptions s where s.member_id = m.id);
  end if;
  return query
    select s.endpoint, s.p256dh, s.auth, 'admin_alert'::text, null::text,
           left(p_key ->> 'text', 300), 0, null::text, p_key ->> 'kind',
           'https://admin.thesciclub.com/'::text, 'admin-alert:' || coalesce(p_key ->> 'kind', ''),
           null::integer
      from public.members m
      join public.push_subscriptions s on s.member_id = m.id
     where m.is_admin and m.status = 'active'
       and (only_member is null or m.id = only_member);
end;
$$;
