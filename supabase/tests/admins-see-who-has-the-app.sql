-- ============================================================================
-- Only an administrator sees who has the iPhone app (20261116210000)
-- and how each member comes to the club (20261204140000)
-- ============================================================================
-- A member is refused; an administrator sees the member seen in the app, with
-- when, and the member with only a notification token, with no date, and not
-- the member with neither. Run against the test project on 2026-11-16 as a
-- probe, as expected. admin_member_ways (checks 3 and 4): refused to a member;
-- for an administrator, an Android app member is not counted as having the
-- iPhone app, and the Home Screen app and a browser are told apart.
--
--   docker run --rm -i --network host -e PGPASSWORD=postgres postgres:17-alpine \
--     psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f - < supabase/tests/admins-see-who-has-the-app.sql
--
-- Rolls back. Do not point it at the hosted project.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

insert into auth.users (id, email) values
  ('aaaaaaaa-a990-0000-0000-00000000000a', 'probe-app-admin@example.com'),
  ('aaaaaaaa-a990-0000-0000-00000000000b', 'probe-app-seen@example.com'),
  ('aaaaaaaa-a990-0000-0000-00000000000c', 'probe-app-token@example.com'),
  ('aaaaaaaa-a990-0000-0000-00000000000d', 'probe-app-none@example.com'),
  ('aaaaaaaa-a990-0000-0000-00000000000e', 'probe-app-android@example.com'),
  ('aaaaaaaa-a990-0000-0000-00000000000f', 'probe-app-pwa@example.com');
insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, city, is_admin)
values
  ('aaaaaaaa-a990-0000-0000-00000000000a', 'peer', 'active', 'Probe admin', '19990009a01', '1980-01-01', 'T1–T6', 'CA', 'Oakland', true),
  ('aaaaaaaa-a990-0000-0000-00000000000b', 'peer', 'active', 'Probe seen', '19990009a02', '1980-01-01', 'T1–T6', 'CA', 'Oakland', false),
  ('aaaaaaaa-a990-0000-0000-00000000000c', 'peer', 'active', 'Probe token', '19990009a03', '1980-01-01', 'T1–T6', 'CA', 'Oakland', false),
  ('aaaaaaaa-a990-0000-0000-00000000000d', 'peer', 'active', 'Probe none', '19990009a04', '1980-01-01', 'T1–T6', 'CA', 'Oakland', false),
  ('aaaaaaaa-a990-0000-0000-00000000000e', 'peer', 'active', 'Probe android', '19990009a05', '1980-01-01', 'T1–T6', 'CA', 'Oakland', false),
  ('aaaaaaaa-a990-0000-0000-00000000000f', 'peer', 'active', 'Probe pwa', '19990009a06', '1980-01-01', 'T1–T6', 'CA', 'Oakland', false);
insert into private.app_seen (user_id, at) values ('aaaaaaaa-a990-0000-0000-00000000000b', now() - interval '2 days');
insert into public.push_subscriptions (member_id, endpoint, p256dh, auth)
values ('aaaaaaaa-a990-0000-0000-00000000000c', 'apns:sandbox:abababababababababababababababababababababababababababababababab', null, null);
-- The Android app: it notes itself as "the app" (app_seen) like the iPhone app does.
insert into private.app_seen (user_id, at) values ('aaaaaaaa-a990-0000-0000-00000000000e', now() - interval '1 day');
insert into public.push_subscriptions (member_id, endpoint, p256dh, auth, fcm_installation)
values ('aaaaaaaa-a990-0000-0000-00000000000e', 'fcm:probe-android-token', null, null, gen_random_uuid());
insert into public.member_device_checks (member_id, seen_at, surface, os) values
  ('aaaaaaaa-a990-0000-0000-00000000000e', now() - interval '1 day', 'app', 'Android'),
  ('aaaaaaaa-a990-0000-0000-00000000000f', now() - interval '3 days', 'home_screen', 'iOS'),
  ('aaaaaaaa-a990-0000-0000-00000000000f', now() - interval '40 days', 'browser', 'macOS');

\echo ''
\echo '== 1. a member (expect ERROR: Not an administrator) =='
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-a990-0000-0000-00000000000b","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
savepoint member;
select * from public.admin_members_with_the_app();
rollback to savepoint member;
reset role;

\echo ''
\echo '== 2. an administrator (expect Probe seen with a time, Probe token with none; no Probe none) =='
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-a990-0000-0000-00000000000a","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
select m.display_name, a.last_seen is not null as has_a_time
  from public.admin_members_with_the_app() a
  join public.members m on m.id = a.member_id
 where m.display_name like 'Probe %'
 order by m.display_name;
reset role;

\echo ''
\echo '== 3. admin_member_ways to a member (expect ERROR: Not an administrator) =='
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-a990-0000-0000-00000000000b","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
savepoint ways_member;
select * from public.admin_member_ways();
rollback to savepoint ways_member;
reset role;

\echo ''
\echo '== 4. admin_member_ways to an administrator (expect PASS) =='
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-a990-0000-0000-00000000000a","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
do $$
declare
  w record;
  fail text := '';
begin
  for w in
    select m.display_name as who, a.*
      from public.admin_member_ways() a
      join public.members m on m.id = a.member_id
     where m.display_name like 'Probe %'
  loop
    if w.who = 'Probe seen' and (w.iphone_app_at is null or w.android_app_at is not null) then
      fail := fail || ' seen';
    elsif w.who = 'Probe token' and w.iphone_app_at is null then
      fail := fail || ' token';
    elsif w.who = 'Probe android' and (w.android_app_at is null or w.iphone_app_at is not null) then
      fail := fail || ' android';
    elsif w.who = 'Probe pwa' and (w.home_screen_at is null or w.browser_at is null
        or w.iphone_app_at is not null or w.android_app_at is not null
        or w.last_seen_at <> w.home_screen_at) then
      fail := fail || ' pwa';
    elsif w.who = 'Probe none' and coalesce(w.iphone_app_at, w.android_app_at, w.home_screen_at,
        w.browser_at, w.last_seen_at) is not null then
      fail := fail || ' none';
    end if;
  end loop;
  if fail <> '' then
    raise exception 'FAIL: admin_member_ways wrong for%', fail;
  end if;
  raise notice 'PASS: iPhone app, Android app, Home Screen app and browser told apart';
end;
$$;
reset role;

rollback;
