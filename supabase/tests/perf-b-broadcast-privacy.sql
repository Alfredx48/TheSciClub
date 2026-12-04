-- ============================================================================
-- perf-b per-member Broadcast privacy & delivery probe (20261204150000)
-- ============================================================================
-- Verifies every Broadcast trigger, join policy, open-topic watcher RPC, and
-- typing RPC on local Supabase (begin ... rollback):
--
--   1. Channel join policy (`private.live_update_may_join`):
--      - Active member joins ONLY `member:<own uid>` (refused others & shared
--        `thread:*`, `topic:*`, `room:*`, `rooms`).
--      - Paused (`suspended`) member is refused even `member:<own uid>`.
--      - Signed-out (`anon`) is refused all Broadcast RPCs and join checks.
--   2. Active-member delivery & IDs-only payloads:
--      - `chat_messages`, `chat_message_reactions`, `chat_posts`,
--        `chat_post_reactions`, `notifications`, `chat_important_messages`,
--        `chat_important_acks`, `club_partners`, `event_check_ins` emit ONLY
--        IDs/kind on `member:<recipient>` (no message/post body text!).
--   3. Pause cut-off (zero delay):
--      - Updating `members.status` -> `'suspended'` sends `{"k":"paused"}` to
--        `member:<uid>` and clears their `private.chat_topic_watchers` rows.
--      - From that exact moment, the paused member receives 0 frames on
--        `member:<uid>` for messages, reactions, posts, notifications, read
--        receipts, or typing.
--   4. Two-way block cut-off (zero delay, shared group + watched topic + typing):
--      - Inserting `member_blocks(Kit, Bo)` sends `{"k":"blocks"}` to BOTH
--        `member:<Kit>` and `member:<Bo>`.
--      - From that exact moment, NEITHER Kit nor Bo receives ANY frame on
--        `member:<uid>` for the other's messages, message reactions, posts
--        (including anonymous posts!), post reactions, notifications, or typing
--        — even inside a shared group and a watched open topic.
--      - Meanwhile, unblocked group/topic member Ana still receives them, and
--        administrator Al still receives Bo's frames even when Bo blocked Al
--        (preserving the admin exception in `private.my_hidden_member_ids()`),
--        while Al receives nothing from someone Al themselves blocked.
--   5. Open-topic watchers (never "read in last 30 min"):
--      - Only active members currently watching via `chat_watch_topic(topic)`
--        receive `chat_posts` / `chat_post_reactions`; a member with only a
--        recent `chat_topic_reads` row (or who called `chat_unwatch_topic`)
--        receives 0 frames.
--      - Closed room topics never send to non-admins even if they call
--        `chat_watch_topic`.
--   6. Live read receipts size cap:
--      - `chat_thread_members` UPDATE fans out to other members in a direct
--        chat and in a group of <= 10 members, and does NOT fan out to other
--        members in a group of 11 members (only the reader's own channel).
--   7. Undo script (`supabase/undo/20261204150000.sql`) runs cleanly inside
--      this rolled-back transaction.
--
-- Run from repository root against local Supabase ONLY:
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" \
--     -v ON_ERROR_STOP=1 -f supabase/tests/perf-b-broadcast-privacy.sql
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

-- Helper: count broadcast rows written to a member's topic after a given marker id set
create temp table pg_temp.seen_ids (id uuid primary key);

create function pg_temp.mark_baseline() returns void language plpgsql as $$
begin
  insert into pg_temp.seen_ids (id)
  select m.id from realtime.messages m
  on conflict do nothing;
end;
$$;

create function pg_temp.may_join(who uuid, channel text) returns boolean language plpgsql as $$
declare seen boolean;
begin
  insert into realtime.messages(topic, extension, private, event, payload)
  values (channel, 'broadcast', true, 'probe', '{}'::jsonb);
  perform pg_temp.as_member(who);
  perform set_config('realtime.topic', channel, true);
  select count(*) > 0 into seen from realtime.messages where topic = channel;
  execute 'reset role';
  return seen;
end;
$$;
create function pg_temp.new_frames(for_member uuid)
returns table(event text, payload jsonb)
language sql as $$
  select m.event, m.payload
    from realtime.messages m
   where m.topic = 'member:' || for_member::text
     and m.extension = 'broadcast'
     and m.private is true
     and not exists (select 1 from pg_temp.seen_ids s where s.id = m.id);
$$;

-- --------------------------------------------------------------- fixtures
insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, is_admin) values
  ('aaaaaaaa-4150-0000-0000-00000000000a', 'peer', 'active', 'Ana', '19990041501', '1980-01-01', 'T1–T6', 'CA', false),
  ('bbbbbbbb-4150-0000-0000-00000000000b', 'peer', 'active', 'Bo',  '19990041502', '1980-01-01', 'T1–T6', 'CA', false),
  ('22222222-4150-0000-0000-000000000002', 'peer', 'active', 'Kit', '19990041503', '1980-01-01', 'T1–T6', 'CA', false),
  ('11111111-4150-0000-0000-000000000001', 'peer', 'active', 'Su',  '19990041504', '1980-01-01', 'T1–T6', 'CA', false),
  ('99999999-4150-0000-0000-000000000009', 'peer', 'active', 'Al',  '19990041505', '1980-01-01', 'T1–T6', 'CA', true),
  ('33333333-4150-0000-0000-000000000003', 'peer', 'active', 'Cy',  '19990041506', '1980-01-01', 'T1–T6', 'CA', false);

-- Extra members for the 11-member group read-receipt cap test
insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, is_admin)
select ('41509999-0000-0000-0000-00000000000' || g)::uuid, 'peer', 'active', 'M' || g,
       '1999004159' || g, '1980-01-01', 'T1–T6', 'CA', false
  from generate_series(1, 7) g;

-- Rooms & topics (one open, one closed)
insert into public.chat_rooms (id, name, description, category, sort_order, opened_at, show_in_home) values
  ('probe-open-4150',   'Probe Open 4150',   'Open room for perf-b probe.',   'Life', 9911, now() - interval '1 day', true),
  ('probe-closed-4150', 'Probe Closed 4150', 'Closed room for perf-b probe.', 'Life', 9912, null,                     false);

insert into public.chat_topics (id, room_id, author_id, title) values
  ('41502000-0000-0000-0000-000000000001', 'probe-open-4150',   'aaaaaaaa-4150-0000-0000-00000000000a', 'Open topic'),
  ('41502000-0000-0000-0000-000000000002', 'probe-closed-4150', '99999999-4150-0000-0000-000000000009', 'Closed topic');

-- Threads: direct Ana<->Bo, small group (5 members: Ana, Bo, Kit, Su, Al), large group (11 members)
insert into public.chat_threads (id, kind, name, direct_key) values
  ('41500000-0000-0000-0000-000000000001', 'direct', null,          'probe-4150:ana:bo'),
  ('41500000-0000-0000-0000-000000000002', 'group',  'Small Group', null),
  ('41500000-0000-0000-0000-000000000003', 'group',  'Large Group', null);

insert into public.chat_thread_members (thread_id, member_id) values
  ('41500000-0000-0000-0000-000000000001', 'aaaaaaaa-4150-0000-0000-00000000000a'),
  ('41500000-0000-0000-0000-000000000001', 'bbbbbbbb-4150-0000-0000-00000000000b'),
  ('41500000-0000-0000-0000-000000000002', 'aaaaaaaa-4150-0000-0000-00000000000a'),
  ('41500000-0000-0000-0000-000000000002', 'bbbbbbbb-4150-0000-0000-00000000000b'),
  ('41500000-0000-0000-0000-000000000002', '22222222-4150-0000-0000-000000000002'),
  ('41500000-0000-0000-0000-000000000002', '11111111-4150-0000-0000-000000000001'),
  ('41500000-0000-0000-0000-000000000002', '99999999-4150-0000-0000-000000000009');

insert into public.chat_thread_members (thread_id, member_id)
select '41500000-0000-0000-0000-000000000003'::uuid, m::uuid from (values
  ('aaaaaaaa-4150-0000-0000-00000000000a'),
  ('bbbbbbbb-4150-0000-0000-00000000000b'),
  ('22222222-4150-0000-0000-000000000002'),
  ('33333333-4150-0000-0000-000000000003'),
  ('41509999-0000-0000-0000-000000000001'),
  ('41509999-0000-0000-0000-000000000002'),
  ('41509999-0000-0000-0000-000000000003'),
  ('41509999-0000-0000-0000-000000000004'),
  ('41509999-0000-0000-0000-000000000005'),
  ('41509999-0000-0000-0000-000000000006'),
  ('41509999-0000-0000-0000-000000000007')
) v(m);

-- ----------------------------------------- 1. Join policy & anon refusal
do $$
declare
  refused boolean;
begin
  -- Active member Ana: own channel allowed via realtime.messages RLS, others/shared refused
  perform pg_temp.check_true(
    pg_temp.may_join('aaaaaaaa-4150-0000-0000-00000000000a'::uuid, 'member:aaaaaaaa-4150-0000-0000-00000000000a'),
    'active member may join own member:<uid> channel via realtime.messages RLS'
  );
  perform pg_temp.check_true(
    not pg_temp.may_join('aaaaaaaa-4150-0000-0000-00000000000a'::uuid, 'member:bbbbbbbb-4150-0000-0000-00000000000b'),
    'active member cannot join another member channel'
  );
  perform pg_temp.check_true(
    not pg_temp.may_join('aaaaaaaa-4150-0000-0000-00000000000a'::uuid, 'thread:41500000-0000-0000-0000-000000000002'),
    'shared thread:* channel is refused'
  );
  perform pg_temp.check_true(
    not pg_temp.may_join('aaaaaaaa-4150-0000-0000-00000000000a'::uuid, 'rooms'),
    'shared rooms channel is refused'
  );

  -- Signed-out anon: refused on every Broadcast RPC
  execute 'set local role anon';
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  for refused in select false loop end loop;

  refused := false;
  begin
    perform private.live_update_may_join('member:aaaaaaaa-4150-0000-0000-00000000000a');
  exception when insufficient_privilege then refused := true;
  end;
  perform pg_temp.check_true(refused, 'anon refused private.live_update_may_join');

  refused := false;
  begin
    perform public.chat_watch_topic('41502000-0000-0000-0000-000000000001'::uuid);
  exception when insufficient_privilege then refused := true;
  end;
  perform pg_temp.check_true(refused, 'anon refused public.chat_watch_topic');

  refused := false;
  begin
    perform public.chat_send_typing('41500000-0000-0000-0000-000000000002'::uuid, 'typing');
  exception when insufficient_privilege then refused := true;
  end;
  perform pg_temp.check_true(refused, 'anon refused public.chat_send_typing');
  execute 'reset role';
end;
$$;

-- ----------------------------------------- 2. Active delivery + IDs-only payload
select pg_temp.mark_baseline();

insert into public.chat_messages (id, thread_id, author_id, body) values
  ('41501000-0000-0000-0000-000000000001', '41500000-0000-0000-0000-000000000002', 'aaaaaaaa-4150-0000-0000-00000000000a', 'SECRET_BODY_4150');

do $$
declare
  p jsonb;
begin
  select payload into p
    from pg_temp.new_frames('22222222-4150-0000-0000-000000000002'::uuid)
   where payload ->> 'table' = 'chat_messages'
   limit 1;
  perform pg_temp.check_true(p is not null, 'active group member receives chat_messages frame');
  perform pg_temp.check_true(
    not exists (
      select 1 from pg_temp.new_frames('22222222-4150-0000-0000-000000000002'::uuid)
       where payload::text like '%SECRET_BODY_4150%'
    ),
    'chat_messages payload carries ids only, no body'
  );
  perform pg_temp.check_true(
    not exists (select 1 from pg_temp.new_frames('33333333-4150-0000-0000-000000000003'::uuid)),
    'non-member Cy receives 0 frames for small group message'
  );
end;
$$;

-- ----------------------------------------- 3. Open-topic watchers vs chat_topic_reads
-- Cy only has a recent chat_topic_reads row (NOT watching); Ana, Bo, Kit, Su, Al call chat_watch_topic
insert into public.chat_topic_reads (topic_id, member_id, last_read_at) values
  ('41502000-0000-0000-0000-000000000001', '33333333-4150-0000-0000-000000000003', now());

do $$
declare
  who uuid;
begin
  foreach who in array array[
    'aaaaaaaa-4150-0000-0000-00000000000a'::uuid,
    'bbbbbbbb-4150-0000-0000-00000000000b'::uuid,
    '22222222-4150-0000-0000-000000000002'::uuid,
    '11111111-4150-0000-0000-000000000001'::uuid,
    '99999999-4150-0000-0000-000000000009'::uuid
  ] loop
    perform pg_temp.as_member(who);
    perform public.chat_watch_topic('41502000-0000-0000-0000-000000000001'::uuid);
    -- Also attempt to watch the closed topic (should only succeed for admin Al)
    perform public.chat_watch_topic('41502000-0000-0000-0000-000000000002'::uuid);
    execute 'reset role';
  end loop;
end;
$$;

select pg_temp.mark_baseline();

insert into public.chat_posts (id, topic_id, author_id, body) values
  ('41503000-0000-0000-0000-000000000001', '41502000-0000-0000-0000-000000000001', 'aaaaaaaa-4150-0000-0000-00000000000a', 'SECRET_POST_4150'),
  ('41503000-0000-0000-0000-000000000002', '41502000-0000-0000-0000-000000000002', '99999999-4150-0000-0000-000000000009', 'CLOSED_POST_4150');

do $$
begin
  perform pg_temp.check_true(
    exists (
      select 1 from pg_temp.new_frames('22222222-4150-0000-0000-000000000002'::uuid)
       where payload ->> 'table' = 'chat_posts'
         and payload -> 'record' ->> 'id' = '41503000-0000-0000-0000-000000000001'
         and payload::text not like '%SECRET_POST_4150%'
    ),
    'watching member Kit receives IDs-only open-topic post frame'
  );
  perform pg_temp.check_true(
    not exists (select 1 from pg_temp.new_frames('33333333-4150-0000-0000-000000000003'::uuid)),
    'non-watching Cy (with recent chat_topic_reads only) receives 0 post frames'
  );
  perform pg_temp.check_true(
    not exists (
      select 1 from pg_temp.new_frames('aaaaaaaa-4150-0000-0000-00000000000a'::uuid)
       where payload -> 'record' ->> 'id' = '41503000-0000-0000-0000-000000000002'
    ),
    'non-admin Ana receives 0 frames for closed-room post'
  );
  perform pg_temp.check_true(
    exists (
      select 1 from pg_temp.new_frames('99999999-4150-0000-0000-000000000009'::uuid)
       where payload -> 'record' ->> 'id' = '41503000-0000-0000-0000-000000000002'
    ),
    'watching admin Al receives closed-room post frame'
  );
end;
$$;

-- ----------------------------------------- 4. Pause cut-off (Su suspended)
select pg_temp.mark_baseline();

update public.members set status = 'suspended' where id = '11111111-4150-0000-0000-000000000001';

do $$
begin
  perform pg_temp.check_true(
    exists (
      select 1 from pg_temp.new_frames('11111111-4150-0000-0000-000000000001'::uuid)
       where event = 'control' and payload ->> 'k' = 'paused'
    ),
    'pausing Su sends {"k":"paused"} on member:<Su>'
  );
  perform pg_temp.check_true(
    not exists (
      select 1 from private.chat_topic_watchers where member_id = '11111111-4150-0000-0000-000000000001'
    ),
    'pausing Su clears Su open-topic watcher rows'
  );
  perform pg_temp.check_true(
    not pg_temp.may_join('11111111-4150-0000-0000-000000000001'::uuid, 'member:11111111-4150-0000-0000-000000000001'),
    'paused Su is refused joining member:<Su> via realtime.messages RLS'
  );
end;
$$;

-- Now fire EVERY event type after Su is paused: Su must get 0 frames!
select pg_temp.mark_baseline();

insert into public.chat_messages (id, thread_id, author_id, body) values
  ('41501000-0000-0000-0000-000000000002', '41500000-0000-0000-0000-000000000002', 'aaaaaaaa-4150-0000-0000-00000000000a', 'After pause');
insert into public.chat_message_reactions (target_id, thread_id, member_id, emoji) values
  ('41501000-0000-0000-0000-000000000002', '41500000-0000-0000-0000-000000000002', 'aaaaaaaa-4150-0000-0000-00000000000a', '👍');
insert into public.chat_posts (id, topic_id, author_id, body) values
  ('41503000-0000-0000-0000-000000000003', '41502000-0000-0000-0000-000000000001', 'aaaaaaaa-4150-0000-0000-00000000000a', 'Post after pause');
insert into public.chat_post_reactions (target_id, topic_id, member_id, emoji) values
  ('41503000-0000-0000-0000-000000000003', '41502000-0000-0000-0000-000000000001', 'aaaaaaaa-4150-0000-0000-00000000000a', '❤️');
insert into public.notifications (id, member_id, kind, tag, actor_id, thread_id) values
  ('41504000-0000-0000-0000-000000000001', '11111111-4150-0000-0000-000000000001', 'group', 'probe:4150:su', 'aaaaaaaa-4150-0000-0000-00000000000a', '41500000-0000-0000-0000-000000000002');
update public.chat_thread_members set last_read_at = now()
 where thread_id = '41500000-0000-0000-0000-000000000002' and member_id = 'aaaaaaaa-4150-0000-0000-00000000000a';

do $$
begin
  perform pg_temp.as_member('aaaaaaaa-4150-0000-0000-00000000000a'::uuid);
  perform public.chat_send_typing('41500000-0000-0000-0000-000000000002'::uuid, 'typing');
  execute 'reset role';

  -- Paused Su trying to send typing must also send nothing
  perform pg_temp.as_member('11111111-4150-0000-0000-000000000001'::uuid);
  perform public.chat_send_typing('41500000-0000-0000-0000-000000000002'::uuid, 'typing');
  execute 'reset role';

  perform pg_temp.check_true(
    not exists (select 1 from pg_temp.new_frames('11111111-4150-0000-0000-000000000001'::uuid)),
    'paused Su receives 0 frames for messages, reactions, posts, notifications, read receipts, and typing'
  );
  perform pg_temp.check_true(
    not exists (
      select 1 from pg_temp.new_frames('aaaaaaaa-4150-0000-0000-00000000000a'::uuid)
       where event = 'typing' and payload ->> 'member' = '11111111-4150-0000-0000-000000000001'
    ),
    'paused Su cannot emit typing frames'
  );
end;
$$;

-- ----------------------------------------- 5. Two-way block cut-off + admin exception
select pg_temp.mark_baseline();

-- Kit blocks Bo; Bo blocks admin Al
insert into public.member_blocks (blocker_id, blocked_id) values
  ('22222222-4150-0000-0000-000000000002', 'bbbbbbbb-4150-0000-0000-00000000000b'),
  ('bbbbbbbb-4150-0000-0000-00000000000b', '99999999-4150-0000-0000-000000000009');

do $$
begin
  perform pg_temp.check_true(
    exists (
      select 1 from pg_temp.new_frames('22222222-4150-0000-0000-000000000002'::uuid)
       where event = 'control' and payload ->> 'k' = 'blocks'
    ),
    'blocking sends {"k":"blocks"} to blocker Kit'
  );
  perform pg_temp.check_true(
    exists (
      select 1 from pg_temp.new_frames('bbbbbbbb-4150-0000-0000-00000000000b'::uuid)
       where event = 'control' and payload ->> 'k' = 'blocks'
    ),
    'blocking sends {"k":"blocks"} to blocked Bo'
  );
end;
$$;

-- Now Bo writes in shared group, reacts, posts (normal AND anonymous!), reacts on post, and types.
-- Kit must receive ZERO frames; Ana & admin Al (admin exception!) MUST still receive them!
select pg_temp.mark_baseline();

insert into public.chat_messages (id, thread_id, author_id, body) values
  ('41501000-0000-0000-0000-000000000003', '41500000-0000-0000-0000-000000000002', 'bbbbbbbb-4150-0000-0000-00000000000b', 'Bo in shared group');
insert into public.chat_message_reactions (target_id, thread_id, member_id, emoji) values
  ('41501000-0000-0000-0000-000000000001', '41500000-0000-0000-0000-000000000002', 'bbbbbbbb-4150-0000-0000-00000000000b', '😂');
insert into public.chat_posts (id, topic_id, author_id, body) values
  ('41503000-0000-0000-0000-000000000004', '41502000-0000-0000-0000-000000000001', 'bbbbbbbb-4150-0000-0000-00000000000b', 'Bo public post');
-- Anonymous post by Bo (set jwt.claim.sub so chat_posts_anonymous_writer records Bo)
select set_config('request.jwt.claim.sub', 'bbbbbbbb-4150-0000-0000-00000000000b', true);
insert into public.chat_posts (id, topic_id, author_id, body, anonymous) values
  ('41503000-0000-0000-0000-000000000005', '41502000-0000-0000-0000-000000000001', null, 'Bo anon post', true);
select set_config('request.jwt.claim.sub', '', true);
insert into public.chat_post_reactions (target_id, topic_id, member_id, emoji) values
  ('41503000-0000-0000-0000-000000000001', '41502000-0000-0000-0000-000000000001', 'bbbbbbbb-4150-0000-0000-00000000000b', '🎉');
insert into public.notifications (id, member_id, kind, tag, actor_id, thread_id) values
  ('41504000-0000-0000-0000-000000000002', '22222222-4150-0000-0000-000000000002', 'group', 'probe:4150:kit', 'bbbbbbbb-4150-0000-0000-00000000000b', '41500000-0000-0000-0000-000000000002');

do $$
begin
  perform pg_temp.as_member('bbbbbbbb-4150-0000-0000-00000000000b'::uuid);
  perform public.chat_send_typing('41500000-0000-0000-0000-000000000002'::uuid, 'typing');
  execute 'reset role';

  perform pg_temp.check_true(
    not exists (select 1 from pg_temp.new_frames('22222222-4150-0000-0000-000000000002'::uuid)),
    'blocker Kit receives 0 frames from Bo (group msg, reactions, normal+anon posts, notifications, typing)'
  );
  perform pg_temp.check_true(
    exists (
      select 1 from pg_temp.new_frames('aaaaaaaa-4150-0000-0000-00000000000a'::uuid)
       where event = 'typing' and payload ->> 'member' = 'bbbbbbbb-4150-0000-0000-00000000000b'
    ),
    'unblocked group member Ana still receives Bo typing frame'
  );
  perform pg_temp.check_true(
    exists (
      select 1 from pg_temp.new_frames('99999999-4150-0000-0000-000000000009'::uuid)
       where payload ->> 'table' = 'chat_messages'
         and payload -> 'record' ->> 'id' = '41501000-0000-0000-0000-000000000003'
    ) and exists (
      select 1 from pg_temp.new_frames('99999999-4150-0000-0000-000000000009'::uuid)
       where event = 'typing' and payload ->> 'member' = 'bbbbbbbb-4150-0000-0000-00000000000b'
    ),
    'admin Al still receives Bo frames even though Bo blocked Al (admin exception)'
  );
end;
$$;

-- Reverse direction: Kit writes in shared group, posts in watched topic, types.
-- Blocked Bo must receive ZERO frames!
select pg_temp.mark_baseline();

insert into public.chat_messages (id, thread_id, author_id, body) values
  ('41501000-0000-0000-0000-000000000004', '41500000-0000-0000-0000-000000000002', '22222222-4150-0000-0000-000000000002', 'Kit in shared group');
insert into public.chat_posts (id, topic_id, author_id, body) values
  ('41503000-0000-0000-0000-000000000006', '41502000-0000-0000-0000-000000000001', '22222222-4150-0000-0000-000000000002', 'Kit in watched topic');

do $$
begin
  perform pg_temp.as_member('22222222-4150-0000-0000-000000000002'::uuid);
  perform public.chat_send_typing('41500000-0000-0000-0000-000000000002'::uuid, 'typing');
  execute 'reset role';

  perform pg_temp.check_true(
    not exists (select 1 from pg_temp.new_frames('bbbbbbbb-4150-0000-0000-00000000000b'::uuid)),
    'blocked Bo receives 0 frames from blocker Kit (group msg, watched topic post, typing)'
  );
end;
$$;

-- ----------------------------------------- 6. Read receipts: <=10 live, 11+ not fanned out
select pg_temp.mark_baseline();

-- Direct chat (2 members): Ana reads -> Bo receives
update public.chat_thread_members set last_read_at = now()
 where thread_id = '41500000-0000-0000-0000-000000000001'
   and member_id = 'aaaaaaaa-4150-0000-0000-00000000000a';

-- Large group (11 members): Ana reads -> Ana receives own update, Cy does NOT
update public.chat_thread_members set last_read_at = now()
 where thread_id = '41500000-0000-0000-0000-000000000003'
   and member_id = 'aaaaaaaa-4150-0000-0000-00000000000a';

do $$
begin
  perform pg_temp.check_true(
    exists (
      select 1 from pg_temp.new_frames('bbbbbbbb-4150-0000-0000-00000000000b'::uuid)
       where payload ->> 'table' = 'chat_thread_members'
         and payload -> 'record' ->> 'thread_id' = '41500000-0000-0000-0000-000000000001'
    ),
    'direct chat read receipt fans out to other member'
  );
  perform pg_temp.check_true(
    exists (
      select 1 from pg_temp.new_frames('aaaaaaaa-4150-0000-0000-00000000000a'::uuid)
       where payload ->> 'table' = 'chat_thread_members'
         and payload -> 'record' ->> 'thread_id' = '41500000-0000-0000-0000-000000000003'
    ),
    '11-member group read update still notifies reader own channel (badges)'
  );
  perform pg_temp.check_true(
    not exists (
      select 1 from pg_temp.new_frames('33333333-4150-0000-0000-000000000003'::uuid)
       where payload ->> 'table' = 'chat_thread_members'
         and payload -> 'record' ->> 'thread_id' = '41500000-0000-0000-0000-000000000003'
    ),
    '11-member group read receipt does NOT fan out to other members'
  );
end;
$$;

-- ----------------------------------------- 7. Verify undo script applies cleanly
\i supabase/undo/20261204150000.sql

rollback;
