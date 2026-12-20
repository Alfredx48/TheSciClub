-- ============================================================================
-- Admin › Stats › App versions: which version of the app members are using
-- ============================================================================
-- The owner, 2026-12-19: "add a tab under stats for App Versions that tracks
-- what version of the app is being used."
--
-- Each device already notes itself once a day (note_device, 20261102000000
-- and 20261210200000): the store app sends its own version ("1.4 (52)"), and
-- the website and the Home Screen app send the release they were built as
-- (app_built, the build minute). Nothing new is collected: this only counts.
--
-- admin_app_versions(p_days) takes each active member's latest check of each
-- kind in the period (the iPhone or iPad app, the Android app, the Home Screen
-- app, a browser) and counts the members on each version, with when each
-- version was first and last seen in the rows kept (180 days). A store app
-- built before it sent its version falls back on the version its notified
-- device last gave, as a member's page does (20261210200000).
--
-- Counts only, never who: the member's page already says which they have.
-- Expand only: one new function.
-- ============================================================================

create or replace function public.admin_app_versions(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365));
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read which app versions members use.' using errcode = '42501';
  end if;

  return (
    with checks as materialized (
      select c.member_id, c.seen_at, c.surface, c.os,
             case when c.surface = 'browser' then 'browser'
                  when c.surface = 'home_screen' then 'home_screen'
                  when c.os = 'Android' then 'android'
                  else 'ios' end as kind,
             case when c.surface <> 'app' then c.app_built
                  else coalesce(c.app_version, (
                    select s.app_version from public.push_subscriptions s
                     where s.member_id = c.member_id and s.app_version is not null
                       and s.device = case when c.os = 'Android' then 'android-store-app'
                                           when c.os = 'iPadOS' then 'ipad-store-app'
                                           else 'iphone-store-app' end
                     order by s.seen_at desc nulls last limit 1)) end as version
        from public.member_device_checks c
        join public.members m on m.id = c.member_id and m.status = 'active'
    ),
    latest as (
      select distinct on (k.member_id, k.kind) k.member_id, k.kind, k.version
        from checks k
       where k.seen_at > since
       order by k.member_id, k.kind, k.seen_at desc
    ),
    ever as (
      select k.kind, k.version, min(k.seen_at) as first_seen, max(k.seen_at) as last_seen
        from checks k
       group by 1, 2
    ),
    counted as (
      select l.kind, l.version, count(*) as members
        from latest l
       group by 1, 2
    )
    select jsonb_build_object(
      'members', (select count(distinct l.member_id) from latest l),
      'recordedSince', (select min(k.seen_at) from checks k),
      'kinds', coalesce((
        select jsonb_object_agg(x.kind, x.list)
          from (
            select c.kind,
                   jsonb_agg(jsonb_build_object(
                     'version', c.version,
                     'members', c.members,
                     'firstSeen', e.first_seen,
                     'lastSeen', e.last_seen
                   ) order by c.members desc) as list
              from counted c
              left join ever e on e.kind = c.kind and e.version is not distinct from c.version
             group by c.kind
          ) x
      ), '{}'::jsonb),
      -- The newest each kind has shown at all, whether or not anybody is on it in the period.
      'newest', coalesce((
        select jsonb_object_agg(n.kind, n.version)
          from (
            select distinct on (e.kind) e.kind, e.version
              from ever e
             where e.version is not null
             order by e.kind, e.first_seen desc
          ) n
      ), '{}'::jsonb)
    )
  );
end;
$$;

revoke all on function public.admin_app_versions(integer) from public, anon;
grant execute on function public.admin_app_versions(integer) to authenticated;

comment on function public.admin_app_versions(integer) is
  'Admin › Stats › App versions: active members on each version of the app, by kind. Counts only. See 20261219200000.';
