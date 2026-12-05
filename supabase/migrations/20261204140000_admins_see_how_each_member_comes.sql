-- ============================================================================
-- Admin → Members can filter by how each member comes to the club
-- ============================================================================
-- The owner, 2026-12-03: filters for the member list by "who has which
-- device", notifications on or off, and "if they have the app, pwa, or
-- website".
--
-- admin_member_reach (20261022040000) already says how many devices have
-- notifications on and when the Home Screen app was last used, and
-- admin_members_with_the_app (20261116210000) who has "the app". But that last
-- one predates the Android app (20261119000000): an Android app member counts
-- as having the iPhone app. This tells the two apart, and adds when each
-- member last came by a browser, and when they were last seen at all.
--
--   * iPhone app: the app noted itself on iOS or iPadOS, or an apns: token;
--     or private.app_seen with nothing saying Android (app_seen is per member,
--     not per phone, and older than the Android app).
--   * Android app: the app noted itself on Android, or an fcm: token.
--   * Home Screen app and browser: member_device_checks, which keeps 180 days.
--
-- Only when, and only for an administrator, as admin_member_reach. Expand
-- only: a new function.
-- ============================================================================

create or replace function public.admin_member_ways()
returns table (
  member_id uuid,
  iphone_app_at timestamptz,
  android_app_at timestamptz,
  home_screen_at timestamptz,
  browser_at timestamptz,
  last_seen_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return query
    with checks as (
      select c.member_id as id,
             max(c.seen_at) filter (where c.surface = 'app' and c.os in ('iOS', 'iPadOS')) as iphone,
             max(c.seen_at) filter (where c.surface = 'app' and c.os = 'Android') as android,
             max(c.seen_at) filter (where c.surface = 'home_screen') as home_screen,
             max(c.seen_at) filter (where c.surface = 'browser') as browser,
             max(c.seen_at) as seen
        from public.member_device_checks c
       group by c.member_id
    ),
    tokens as (
      select p.member_id as id,
             max(p.created_at) filter (where p.endpoint like 'apns:%') as apns,
             max(p.created_at) filter (where p.endpoint like 'fcm:%') as fcm
        from public.push_subscriptions p
       where p.endpoint like 'apns:%' or p.endpoint like 'fcm:%'
       group by p.member_id
    ),
    ways as (
      select m.id,
             ck.iphone, ck.android, ck.home_screen, ck.browser, ck.seen,
             t.apns, t.fcm,
             a.at as app_seen
        from public.members m
        left join checks ck on ck.id = m.id
        left join tokens t on t.id = m.id
        left join private.app_seen a on a.user_id = m.id
       where not m.is_seed
    )
    select w.id,
           coalesce(
             greatest(w.iphone, w.apns),
             case when w.android is null and w.fcm is null then w.app_seen end
           ),
           greatest(w.android, w.fcm,
                    case when w.android is not null or w.fcm is not null then w.app_seen end),
           w.home_screen,
           w.browser,
           greatest(w.seen, w.app_seen)
      from ways w;
end;
$$;

comment on function public.admin_member_ways() is
  'For Admin → Members: when each member last came by the iPhone app, the Android app, the Home Screen app and a browser. See 20261204140000.';

revoke all on function public.admin_member_ways() from public, anon;
grant execute on function public.admin_member_ways() to authenticated;
