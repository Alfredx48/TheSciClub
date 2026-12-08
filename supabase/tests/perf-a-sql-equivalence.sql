-- ============================================================================
-- perf-a SQL equivalence & privacy probe (20261208010000 & 20261208020000)
-- ============================================================================
-- Compares every SECURITY DEFINER rewrite and view change in 20261208010000
-- and 20261208020000 against its exact origin/main definition (by running the
-- undo scripts inside this rolled-back transaction), row for row, across:
--   - Ana: active member
--   - Su:  paused (suspended) member — must read nothing
--   - Kit: active member who blocked Bo (shared group + direct + room posts)
--   - Bo:  active member blocked by Kit, who also blocked admin Al
--   - Al:  club administrator (closed room + admin exception on Bo's block)
--   - anon: signed-out visitor — must be refused (42501)
--
-- Also verifies 4-hour vote decay in home_topics_ranked (20261205110000) and
-- verifies chat_mark_posts_seen(uuid[], text) returns the newly counted post
-- ids (setof uuid, 20261207080000) and writes both chat_post_views and
-- chat_post_view_devices with identical visibility rules.
--
-- Run from the repository root against local Supabase ONLY:
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" \
--     -v ON_ERROR_STOP=1 -f supabase/tests/perf-a-sql-equivalence.sql
--
-- Every check prints PASS or stops with FAIL. Rolls back.
-- ============================================================================

\set ON_ERROR_STOP on
\pset pager off

begin;

create function pg_temp.check_true(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is true then
    raise notice 'PASS: %', label;
  else
    raise exception 'FAIL: %', label;
  end if;
end;
$$;

create function pg_temp.as_member(who uuid) returns void language plpgsql as $$
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', who::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
end;
$$;

-- --------------------------------------------------------------- fixtures
insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, is_admin) values
  ('aaaaaaaa-4130-0000-0000-00000000000a', 'peer', 'active',    'Ana', '19990041301', '1980-01-01', 'T1–T6', 'CA', false),
  ('bbbbbbbb-4130-0000-0000-00000000000b', 'peer', 'active',    'Bo',  '19990041302', '1980-01-01', 'T1–T6', 'CA', false),
  ('cccccccc-4130-0000-0000-00000000000c', 'peer', 'active',    'Cy',  '19990041303', '1980-01-01', 'T1–T6', 'CA', false),
  ('22222222-4130-0000-0000-000000000002', 'peer', 'active',    'Kit', '19990041304', '1980-01-01', 'T1–T6', 'CA', false),
  ('11111111-4130-0000-0000-000000000001', 'peer', 'suspended', 'Su',  '19990041305', '1980-01-01', 'T1–T6', 'CA', false),
  ('99999999-4130-0000-0000-000000000009', 'peer', 'active',    'Al',  '19990041306', '1980-01-01', 'T1–T6', 'CA', true);

-- Confirmed auth.users emails for notification_emails_due
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role) values
  ('aaaaaaaa-4130-0000-0000-00000000000a', 'ana-4130@example.test', now() - interval '10 days', '{}', '{}', 'authenticated', 'authenticated'),
  ('bbbbbbbb-4130-0000-0000-00000000000b', 'bo-4130@example.test',  now() - interval '10 days', '{}', '{}', 'authenticated', 'authenticated'),
  ('22222222-4130-0000-0000-000000000002', 'kit-4130@example.test', now() - interval '10 days', '{}', '{}', 'authenticated', 'authenticated')
on conflict (id) do nothing;

-- Threads: direct Ana<->Cy, direct Kit<->Bo, direct Su<->Cy, shared group (Ana, Kit, Bo, Cy, Su, Al)
insert into public.chat_threads (id, kind, name, direct_key) values
  ('41300000-0000-0000-0000-000000000001', 'direct', null,     'probe-4130:ana:cy'),
  ('41300000-0000-0000-0000-000000000002', 'direct', null,     'probe-4130:kit:bo'),
  ('41300000-0000-0000-0000-000000000003', 'direct', null,     'probe-4130:su:cy'),
  ('41300000-0000-0000-0000-000000000004', 'group',  'Shared', null);

insert into public.chat_thread_members (thread_id, member_id, last_read_at)
select t::uuid, m::uuid, now() - interval '2 hours' from (values
  ('41300000-0000-0000-0000-000000000001', 'aaaaaaaa-4130-0000-0000-00000000000a'),
  ('41300000-0000-0000-0000-000000000001', 'cccccccc-4130-0000-0000-00000000000c'),
  ('41300000-0000-0000-0000-000000000002', '22222222-4130-0000-0000-000000000002'),
  ('41300000-0000-0000-0000-000000000002', 'bbbbbbbb-4130-0000-0000-00000000000b'),
  ('41300000-0000-0000-0000-000000000003', '11111111-4130-0000-0000-000000000001'),
  ('41300000-0000-0000-0000-000000000003', 'cccccccc-4130-0000-0000-00000000000c'),
  ('41300000-0000-0000-0000-000000000004', 'aaaaaaaa-4130-0000-0000-00000000000a'),
  ('41300000-0000-0000-0000-000000000004', '22222222-4130-0000-0000-000000000002'),
  ('41300000-0000-0000-0000-000000000004', 'bbbbbbbb-4130-0000-0000-00000000000b'),
  ('41300000-0000-0000-0000-000000000004', 'cccccccc-4130-0000-0000-00000000000c'),
  ('41300000-0000-0000-0000-000000000004', '11111111-4130-0000-0000-000000000001'),
  ('41300000-0000-0000-0000-000000000004', '99999999-4130-0000-0000-000000000009')
) v(t, m);

insert into public.chat_messages (id, thread_id, author_id, body, created_at) values
  ('41301000-0000-0000-0000-000000000001', '41300000-0000-0000-0000-000000000001', 'cccccccc-4130-0000-0000-00000000000c', 'Hi Ana',         now() - interval '30 minutes'),
  ('41301000-0000-0000-0000-000000000002', '41300000-0000-0000-0000-000000000002', 'bbbbbbbb-4130-0000-0000-00000000000b', 'From Bo',        now() - interval '25 minutes'),
  ('41301000-0000-0000-0000-000000000003', '41300000-0000-0000-0000-000000000002', null,                                   'System line',    now() - interval '20 minutes'),
  ('41301000-0000-0000-0000-000000000004', '41300000-0000-0000-0000-000000000003', 'cccccccc-4130-0000-0000-00000000000c', 'To Su',          now() - interval '15 minutes'),
  ('41301000-0000-0000-0000-000000000005', '41300000-0000-0000-0000-000000000004', 'cccccccc-4130-0000-0000-00000000000c', 'Group Cy',       now() - interval '12 minutes'),
  ('41301000-0000-0000-0000-000000000006', '41300000-0000-0000-0000-000000000004', '22222222-4130-0000-0000-000000000002', 'Group Kit',      now() - interval '10 minutes'),
  ('41301000-0000-0000-0000-000000000007', '41300000-0000-0000-0000-000000000004', 'bbbbbbbb-4130-0000-0000-00000000000b', 'Group Bo last',  now() - interval '5 minutes');

-- Message reactions (stamped by chat_message_reactions_stamp_when at transaction now())
insert into public.chat_message_reactions (target_id, thread_id, member_id, emoji) values
  ('41301000-0000-0000-0000-000000000001', '41300000-0000-0000-0000-000000000001', 'aaaaaaaa-4130-0000-0000-00000000000a', '❤️'),
  ('41301000-0000-0000-0000-000000000005', '41300000-0000-0000-0000-000000000004', 'bbbbbbbb-4130-0000-0000-00000000000b', '😂');

-- Rooms: one open home room, one closed room
insert into public.chat_rooms (id, name, description, category, sort_order, opened_at, show_in_home) values
  ('probe-open-4130',   'Probe Open 4130',   'Open home room for perf-a probe.',   'Life', 9901, now() - interval '1 day', true),
  ('probe-closed-4130', 'Probe Closed 4130', 'Closed room for perf-a probe.',      'Life', 9902, null,                     true);

-- Topics: Ana in open, Bo in open, Kit in open, Ana in closed, plus Bo anonymous in open
insert into public.chat_topics (id, room_id, author_id, title, created_at, last_post_at, anonymous) values
  ('41302000-0000-0000-0000-000000000001', 'probe-open-4130',   'aaaaaaaa-4130-0000-0000-00000000000a', 'Ana topic',    now() - interval '1 hour',    now() - interval '4 minutes',  false),
  ('41302000-0000-0000-0000-000000000002', 'probe-open-4130',   'bbbbbbbb-4130-0000-0000-00000000000b', 'Bo topic',     now() - interval '50 minutes', now() - interval '3 minutes', false),
  ('41302000-0000-0000-0000-000000000003', 'probe-open-4130',   '22222222-4130-0000-0000-000000000002', 'Kit topic',    now() - interval '40 minutes', now() - interval '2 minutes', false),
  ('41302000-0000-0000-0000-000000000004', 'probe-closed-4130', 'aaaaaaaa-4130-0000-0000-00000000000a', 'Closed topic', now() - interval '30 minutes', now() - interval '1 minute',  false);

insert into public.chat_posts (id, topic_id, author_id, body, created_at, anonymous) values
  ('41303000-0000-0000-0000-000000000001', '41302000-0000-0000-0000-000000000001', 'aaaaaaaa-4130-0000-0000-00000000000a', 'Ana opener',    now() - interval '1 hour',     false),
  ('41303000-0000-0000-0000-000000000002', '41302000-0000-0000-0000-000000000001', 'bbbbbbbb-4130-0000-0000-00000000000b', 'Bo reply',      now() - interval '30 minutes', false),
  ('41303000-0000-0000-0000-000000000003', '41302000-0000-0000-0000-000000000001', 'cccccccc-4130-0000-0000-00000000000c', 'Cy reply',      now() - interval '10 minutes', false),
  ('41303000-0000-0000-0000-000000000004', '41302000-0000-0000-0000-000000000001', '22222222-4130-0000-0000-000000000002', 'Kit reply',     now() - interval '4 minutes',  false),
  ('41303000-0000-0000-0000-000000000005', '41302000-0000-0000-0000-000000000002', 'bbbbbbbb-4130-0000-0000-00000000000b', 'Bo opener',     now() - interval '50 minutes', false),
  ('41303000-0000-0000-0000-000000000006', '41302000-0000-0000-0000-000000000003', '22222222-4130-0000-0000-000000000002', 'Kit opener',    now() - interval '40 minutes', false),
  ('41303000-0000-0000-0000-000000000007', '41302000-0000-0000-0000-000000000004', 'aaaaaaaa-4130-0000-0000-00000000000a', 'Closed opener', now() - interval '30 minutes', false);

-- Bo posts an anonymous topic + opener so the trigger records his identity.
select set_config('request.jwt.claim.sub', 'bbbbbbbb-4130-0000-0000-00000000000b', true);
insert into public.chat_topics (id, room_id, author_id, title, anonymous) values
  ('41302000-0000-0000-0000-000000000005', 'probe-open-4130', null, 'Anon Bo', true);
insert into public.chat_posts (id, topic_id, author_id, body, anonymous) values
  ('41303000-0000-0000-0000-000000000008', '41302000-0000-0000-0000-000000000005', null, 'Anon opener', true);
select set_config('request.jwt.claim.sub', '', true);

-- Likes, downvotes (both fresh < 4h and expired > 4h for 20261205110000 decay), boosts, reactions, views
insert into public.chat_post_likes (post_id, member_id, liked_at) values
  ('41303000-0000-0000-0000-000000000001', 'bbbbbbbb-4130-0000-0000-00000000000b', now() - interval '30 minutes'),
  ('41303000-0000-0000-0000-000000000001', 'cccccccc-4130-0000-0000-00000000000c', now() - interval '6 hours'),
  ('41303000-0000-0000-0000-000000000003', 'aaaaaaaa-4130-0000-0000-00000000000a', now() - interval '1 hour'),
  ('41303000-0000-0000-0000-000000000006', 'aaaaaaaa-4130-0000-0000-00000000000a', now() - interval '5 hours'),
  ('41303000-0000-0000-0000-000000000007', '99999999-4130-0000-0000-000000000009', now() - interval '1 hour');

insert into public.chat_post_downvotes (post_id, member_id, downvoted_at) values
  ('41303000-0000-0000-0000-000000000001', '22222222-4130-0000-0000-000000000002', now() - interval '10 minutes'),
  ('41303000-0000-0000-0000-000000000002', 'cccccccc-4130-0000-0000-00000000000c', now() - interval '5 hours');

insert into public.chat_post_boosts (post_id, admin_id, boosted_at) values
  ('41303000-0000-0000-0000-000000000001', '99999999-4130-0000-0000-000000000009', now() - interval '1 hour');

insert into public.chat_post_reactions (target_id, member_id, emoji) values
  ('41303000-0000-0000-0000-000000000001', 'bbbbbbbb-4130-0000-0000-00000000000b', '👍'),
  ('41303000-0000-0000-0000-000000000001', '22222222-4130-0000-0000-000000000002', '❤️'),
  ('41303000-0000-0000-0000-000000000007', '99999999-4130-0000-0000-000000000009', '🎉');

insert into public.chat_post_views (post_id, member_id) values
  ('41303000-0000-0000-0000-000000000001', '99999999-4130-0000-0000-000000000009');

-- Notifications (including already-emailed and un-emailed for notification_emails_due)
insert into public.notifications (id, member_id, kind, tag, actor_id, thread_id, topic_id, post_id, created_at) values
  ('41304000-0000-0000-0000-000000000001', 'aaaaaaaa-4130-0000-0000-00000000000a', 'direct', 'probe:4130:1', 'cccccccc-4130-0000-0000-00000000000c', '41300000-0000-0000-0000-000000000001', null, null, now() - interval '25 minutes'),
  ('41304000-0000-0000-0000-000000000002', '22222222-4130-0000-0000-000000000002', 'reply',  'probe:4130:2', 'bbbbbbbb-4130-0000-0000-00000000000b', null, '41302000-0000-0000-0000-000000000001', '41303000-0000-0000-0000-000000000002', now() - interval '20 minutes'),
  ('41304000-0000-0000-0000-000000000003', '22222222-4130-0000-0000-000000000002', 'reply',  'probe:4130:3', 'cccccccc-4130-0000-0000-00000000000c', null, '41302000-0000-0000-0000-000000000001', '41303000-0000-0000-0000-000000000003', now() - interval '15 minutes'),
  ('41304000-0000-0000-0000-000000000004', '99999999-4130-0000-0000-000000000009', 'report', 'probe:4130:4', 'bbbbbbbb-4130-0000-0000-00000000000b', null, '41302000-0000-0000-0000-000000000004', '41303000-0000-0000-0000-000000000007', now() - interval '12 minutes'),
  ('41304000-0000-0000-0000-000000000005', '11111111-4130-0000-0000-000000000001', 'direct', 'probe:4130:5', 'cccccccc-4130-0000-0000-00000000000c', '41300000-0000-0000-0000-000000000003', null, null, now() - interval '15 minutes');

insert into private.notification_emailed (notification_id, through) values
  ('41304000-0000-0000-0000-000000000003', now() - interval '5 minutes');

-- Blocks applied after the messages and posts were sent (Kit blocked Bo; Bo blocked admin Al).
insert into public.member_blocks (blocker_id, blocked_id) values
  ('22222222-4130-0000-0000-000000000002', 'bbbbbbbb-4130-0000-0000-00000000000b'),
  ('bbbbbbbb-4130-0000-0000-00000000000b', '99999999-4130-0000-0000-000000000009');

-- Events for event_photo_is_mine_to_see: one club event, one private people-only event (Ana invited)
insert into public.events (id, title, description, description_html, start_time, location, host_name, audience, photo_path, more_photos) values
  ('41305000-0000-0000-0000-000000000001', 'Club Probe', 'Club event', '<p>Club event</p>', now() + interval '3 days', 'Hall', 'Probe Host', 'club',
   'events/41305000-0000-0000-0000-000000000001/cover.jpg',
   '[{"path":"events/41305000-0000-0000-0000-000000000001/extra.jpg"}]'::jsonb),
  ('41305000-0000-0000-0000-000000000002', 'Private Probe', 'Private event', '<p>Private event</p>', now() + interval '4 days', 'Room', 'Probe Host', 'people',
   'events/41305000-0000-0000-0000-000000000002/cover.jpg',
   '[{"path":"events/41305000-0000-0000-0000-000000000002/extra.jpg"}]'::jsonb);

insert into public.event_invitees (event_id, member_id) values
  ('41305000-0000-0000-0000-000000000002', 'aaaaaaaa-4130-0000-0000-00000000000a');

-- Snapshot tables for NEW vs OLD comparison
create temp table pg_temp.snap_badges (phase text, who uuid, row_json jsonb);
create temp table pg_temp.snap_threads (phase text, who uuid, row_json jsonb);
create temp table pg_temp.snap_scores (phase text, who uuid, row_json jsonb);
create temp table pg_temp.snap_ranked (phase text, who uuid, row_json jsonb);
create temp table pg_temp.snap_home (phase text, who uuid, row_json jsonb);
create temp table pg_temp.snap_authors (phase text, who uuid, row_json jsonb);
create temp table pg_temp.snap_photos (phase text, who uuid, path text, ok boolean);
create temp table pg_temp.snap_emails (phase text, row_json jsonb);
grant all on pg_temp.snap_badges, pg_temp.snap_threads, pg_temp.snap_scores,
  pg_temp.snap_ranked, pg_temp.snap_home, pg_temp.snap_authors,
  pg_temp.snap_photos, pg_temp.snap_emails to authenticated;

create function pg_temp.capture(p_phase text) returns void language plpgsql as $$
declare
  p_who uuid;
  p_posts uuid[] := array[
    '41303000-0000-0000-0000-000000000001'::uuid,
    '41303000-0000-0000-0000-000000000002'::uuid,
    '41303000-0000-0000-0000-000000000003'::uuid,
    '41303000-0000-0000-0000-000000000005'::uuid,
    '41303000-0000-0000-0000-000000000006'::uuid,
    '41303000-0000-0000-0000-000000000007'::uuid,
    '41303000-0000-0000-0000-000000000008'::uuid
  ];
  p_members uuid[] := array[
    'aaaaaaaa-4130-0000-0000-00000000000a'::uuid,
    'bbbbbbbb-4130-0000-0000-00000000000b'::uuid,
    'cccccccc-4130-0000-0000-00000000000c'::uuid,
    '22222222-4130-0000-0000-000000000002'::uuid,
    '11111111-4130-0000-0000-000000000001'::uuid,
    '99999999-4130-0000-0000-000000000009'::uuid
  ];
  p_paths text[] := array[
    'aaaaaaaa-4130-0000-0000-00000000000a/avatar.jpg',
    'events/41305000-0000-0000-0000-000000000001/cover.jpg',
    'events/41305000-0000-0000-0000-000000000001/extra.jpg',
    'events/41305000-0000-0000-0000-000000000002/cover.jpg',
    'events/41305000-0000-0000-0000-000000000002/extra.jpg',
    'events/41305000-0000-0000-0000-000000000002/unattached.jpg',
    'events/not-a-uuid/cover.jpg'
  ];
  p_path text;
begin
  -- notification_emails_due runs as postgres/definer at 10:00 America/Los_Angeles
  -- Sort ids deterministically so scan plan differences never flake jsonb equality.
  insert into pg_temp.snap_emails (phase, row_json)
  select p_phase,
         jsonb_set(
           to_jsonb(d),
           '{ids}',
           coalesce((select jsonb_agg(x order by x) from unnest(d.ids) x), '[]'::jsonb)
         )
    from private.notification_emails_due('2026-12-08 18:00:00+00'::timestamptz) d
   where d.member_id = any(p_members);

  foreach p_who in array array[
    'aaaaaaaa-4130-0000-0000-00000000000a'::uuid, -- Ana (active)
    '11111111-4130-0000-0000-000000000001'::uuid, -- Su (paused)
    '22222222-4130-0000-0000-000000000002'::uuid, -- Kit (blocker)
    'bbbbbbbb-4130-0000-0000-00000000000b'::uuid, -- Bo (blocked by Kit; blocked Al)
    '99999999-4130-0000-0000-000000000009'::uuid  -- Al (admin)
  ] loop
    perform pg_temp.as_member(p_who);

    insert into pg_temp.snap_badges (phase, who, row_json)
    select p_phase, p_who, to_jsonb(r) from public.my_badge_counts() r;

    insert into pg_temp.snap_threads (phase, who, row_json)
    select p_phase, p_who, to_jsonb(r) from public.chat_my_threads() r;

    insert into pg_temp.snap_scores (phase, who, row_json)
    select p_phase, p_who, to_jsonb(r) from public.chat_post_scores(p_posts) r;

    insert into pg_temp.snap_ranked (phase, who, row_json)
    select p_phase, p_who, to_jsonb(r) from public.home_topics_ranked(40) r;

    insert into pg_temp.snap_home (phase, who, row_json)
    select p_phase, p_who, public.home_feed('all', 'ranking', 40);

    insert into pg_temp.snap_authors (phase, who, row_json)
    select p_phase, p_who, to_jsonb(a)
      from public.chat_authors a
     where a.id = any(p_members);

    foreach p_path in array p_paths loop
      insert into pg_temp.snap_photos (phase, who, path, ok)
      values (p_phase, p_who, p_path, public.event_photo_is_mine_to_see(p_path));
    end loop;

    execute 'reset role';
  end loop;
end;
$$;

-- 1. Capture NEW outputs
select pg_temp.capture('new');

-- 2. Check chat_mark_posts_seen for active, paused, admin (including setof uuid return)
-- Roll back to savepoint afterward so inserted chat_post_views do not shift
-- home_feed's view_count between capture('new') and capture('old').
savepoint sp_mark_seen;
do $$
declare
  p_posts uuid[] := array[
    '41303000-0000-0000-0000-000000000001'::uuid, -- Ana's own open post
    '41303000-0000-0000-0000-000000000003'::uuid, -- Cy's open reply (Ana already liked it!)
    '41303000-0000-0000-0000-000000000005'::uuid, -- Bo's open post (unseen & unliked by Ana)
    '41303000-0000-0000-0000-000000000007'::uuid  -- Closed room post
  ];
  newly uuid[];
  again uuid[];
  cnt_views integer;
  cnt_devices integer;
begin
  -- Active member Ana: writes views for posts 3 & 5 (not own post 1, not closed room 7),
  -- and returns ONLY post 5 as newly counted (post 3 was already counted by Ana's like).
  perform pg_temp.as_member('aaaaaaaa-4130-0000-0000-00000000000a'::uuid);
  select coalesce(array_agg(id order by id), '{}'::uuid[]) into newly
    from public.chat_mark_posts_seen(p_posts, 'mobile') id;
  select coalesce(array_agg(id order by id), '{}'::uuid[]) into again
    from public.chat_mark_posts_seen(p_posts, 'mobile') id;
  execute 'reset role';
  select count(*) into cnt_views from public.chat_post_views where member_id = 'aaaaaaaa-4130-0000-0000-00000000000a' and post_id = any(p_posts);
  select count(*) into cnt_devices from public.chat_post_view_devices where member_id = 'aaaaaaaa-4130-0000-0000-00000000000a' and post_id = any(p_posts);
  perform pg_temp.check_true(
    cnt_views = 2 and cnt_devices = 2
      and newly = array['41303000-0000-0000-0000-000000000005'::uuid]
      and again = '{}'::uuid[],
    'chat_mark_posts_seen active member records readable non-own posts and returns only newly counted ids'
  );

  -- Paused member Su: writes and returns nothing
  perform pg_temp.as_member('11111111-4130-0000-0000-000000000001'::uuid);
  select coalesce(array_agg(id order by id), '{}'::uuid[]) into newly
    from public.chat_mark_posts_seen(p_posts, 'desktop') id;
  execute 'reset role';
  select count(*) into cnt_views from public.chat_post_views where member_id = '11111111-4130-0000-0000-000000000001' and post_id = any(p_posts);
  perform pg_temp.check_true(
    cnt_views = 0 and newly = '{}'::uuid[],
    'chat_mark_posts_seen paused member writes and returns nothing'
  );

  -- Admin Al: writes views for posts 3, 5, 7 (already had view on post 1);
  -- returns posts 3 & 5 (already liked & reacted on post 7).
  perform pg_temp.as_member('99999999-4130-0000-0000-000000000009'::uuid);
  select coalesce(array_agg(id order by id), '{}'::uuid[]) into newly
    from public.chat_mark_posts_seen(p_posts, 'desktop') id;
  execute 'reset role';
  select count(*) into cnt_views from public.chat_post_views where member_id = '99999999-4130-0000-0000-000000000009' and post_id = '41303000-0000-0000-0000-000000000007';
  perform pg_temp.check_true(
    cnt_views = 1
      and newly = array[
        '41303000-0000-0000-0000-000000000003'::uuid,
        '41303000-0000-0000-0000-000000000005'::uuid
      ],
    'chat_mark_posts_seen admin records closed room post and excludes already-liked post from newly counted ids'
  );
end;
$$;
rollback to savepoint sp_mark_seen;
release savepoint sp_mark_seen;

-- 3. Signed-out (anon) must be refused on every rewritten function and view
do $$
declare
  fn text;
  refused boolean;
begin
  execute 'set local role anon';
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);

  foreach fn in array array[
    'select * from public.my_badge_counts()',
    'select * from public.chat_my_threads()',
    'select * from public.chat_post_scores(array[''41303000-0000-0000-0000-000000000001''::uuid])',
    'select * from public.chat_mark_posts_seen(array[''41303000-0000-0000-0000-000000000001''::uuid], ''mobile'')',
    'select * from public.home_topics_ranked(5)',
    'select public.home_feed(''all'', ''ranking'', 5)',
    'select * from public.chat_authors limit 1',
    'select public.event_photo_is_mine_to_see(''events/41305000-0000-0000-0000-000000000001/cover.jpg'')'
  ] loop
    refused := false;
    begin
      execute fn;
    exception when insufficient_privilege then
      refused := true;
    end;
    perform pg_temp.check_true(refused, format('anon refused: %s', fn));
  end loop;
  execute 'reset role';
end;
$$;

-- 4. Apply both undo scripts inside this rolled-back transaction, then capture OLD
\i supabase/undo/20261208010000.sql
\i supabase/undo/20261208020000.sql

select pg_temp.capture('old');

-- 6. Compare NEW vs OLD row-for-row on every table
do $$
declare
  diff_cnt integer;
begin
  -- my_badge_counts
  select count(*) into diff_cnt from (
    (select who, row_json from pg_temp.snap_badges where phase = 'new'
     except all
     select who, row_json from pg_temp.snap_badges where phase = 'old')
    union all
    (select who, row_json from pg_temp.snap_badges where phase = 'old'
     except all
     select who, row_json from pg_temp.snap_badges where phase = 'new')
  ) d;
  perform pg_temp.check_true(diff_cnt = 0, 'my_badge_counts: NEW = OLD for all personas');

  -- chat_my_threads
  select count(*) into diff_cnt from (
    (select who, row_json from pg_temp.snap_threads where phase = 'new'
     except all
     select who, row_json from pg_temp.snap_threads where phase = 'old')
    union all
    (select who, row_json from pg_temp.snap_threads where phase = 'old'
     except all
     select who, row_json from pg_temp.snap_threads where phase = 'new')
  ) d;
  perform pg_temp.check_true(diff_cnt = 0, 'chat_my_threads: NEW = OLD for all personas');

  -- Explicit paused-member assertion on chat_my_threads
  perform pg_temp.check_true(
    not exists (select 1 from pg_temp.snap_threads where phase = 'new' and who = '11111111-4130-0000-0000-000000000001'),
    'chat_my_threads: paused member reads 0 rows'
  );

  -- chat_post_scores
  select count(*) into diff_cnt from (
    (select who, row_json from pg_temp.snap_scores where phase = 'new'
     except all
     select who, row_json from pg_temp.snap_scores where phase = 'old')
    union all
    (select who, row_json from pg_temp.snap_scores where phase = 'old'
     except all
     select who, row_json from pg_temp.snap_scores where phase = 'new')
  ) d;
  perform pg_temp.check_true(diff_cnt = 0, 'chat_post_scores: NEW = OLD for all personas');

  -- home_topics_ranked
  select count(*) into diff_cnt from (
    (select who, row_json from pg_temp.snap_ranked where phase = 'new'
     except all
     select who, row_json from pg_temp.snap_ranked where phase = 'old')
    union all
    (select who, row_json from pg_temp.snap_ranked where phase = 'old'
     except all
     select who, row_json from pg_temp.snap_ranked where phase = 'new')
  ) d;
  perform pg_temp.check_true(diff_cnt = 0, 'home_topics_ranked: NEW = OLD for all personas');

  -- home_feed
  select count(*) into diff_cnt from (
    (select who, row_json from pg_temp.snap_home where phase = 'new'
     except all
     select who, row_json from pg_temp.snap_home where phase = 'old')
    union all
    (select who, row_json from pg_temp.snap_home where phase = 'old'
     except all
     select who, row_json from pg_temp.snap_home where phase = 'new')
  ) d;
  perform pg_temp.check_true(diff_cnt = 0, 'home_feed: NEW = OLD for all personas');

  -- Explicit paused-member assertion on home_feed
  perform pg_temp.check_true(
    (select row_json from pg_temp.snap_home where phase = 'new' and who = '11111111-4130-0000-0000-000000000001') = '[]'::jsonb,
    'home_feed: paused member reads []'
  );

  -- chat_authors
  select count(*) into diff_cnt from (
    (select who, row_json from pg_temp.snap_authors where phase = 'new'
     except all
     select who, row_json from pg_temp.snap_authors where phase = 'old')
    union all
    (select who, row_json from pg_temp.snap_authors where phase = 'old'
     except all
     select who, row_json from pg_temp.snap_authors where phase = 'new')
  ) d;
  perform pg_temp.check_true(diff_cnt = 0, 'chat_authors: NEW = OLD for all personas');

  -- event_photo_is_mine_to_see
  select count(*) into diff_cnt from (
    (select who, path, ok from pg_temp.snap_photos where phase = 'new'
     except all
     select who, path, ok from pg_temp.snap_photos where phase = 'old')
    union all
    (select who, path, ok from pg_temp.snap_photos where phase = 'old'
     except all
     select who, path, ok from pg_temp.snap_photos where phase = 'new')
  ) d;
  perform pg_temp.check_true(diff_cnt = 0, 'event_photo_is_mine_to_see: NEW = OLD for all personas & paths');

  -- notification_emails_due
  select count(*) into diff_cnt from (
    (select row_json from pg_temp.snap_emails where phase = 'new'
     except all
     select row_json from pg_temp.snap_emails where phase = 'old')
    union all
    (select row_json from pg_temp.snap_emails where phase = 'old'
     except all
     select row_json from pg_temp.snap_emails where phase = 'new')
  ) d;
  perform pg_temp.check_true(diff_cnt = 0, 'notification_emails_due: NEW = OLD');
end;
$$;

rollback;
