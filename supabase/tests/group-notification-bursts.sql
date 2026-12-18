-- ============================================================================
-- Limit repeated group badge signals (20261218210000)
-- ============================================================================
-- Verifies in a single rolled-back transaction:
--   1. Message #1 (0 -> 1) emits 1 notification INSERT per active, unmuted,
--      unblocked recipient; 0 to sender, muted, paused, or blocked pairs
--      (preserving the admin exception when a member blocks an admin).
--   2. Burst messages #2..#5 (both same-author and different-author) emit 0
--      notification UPDATE frames while rows stay unseen and unread, while
--      notifications.count still increments for the bell list.
--   3. Reading on another device (chat_mark_thread_read) emits both
--      thread_member UPDATE and notification UPDATE to the reader's channel,
--      clears my_badge_counts(), and the next message emits a fresh INSERT.
--   4. Opening the bell (notifications_mark_seen) emits notification UPDATE;
--      the next message resets seen_at to null and emits notification UPDATE
--      (re-lighting the bell), and the message after that emits 0 frames.
--   5. Post-block transition: if a member's unread notification was from an
--      author who is later blocked (either direction for non-admins; blocker
--      direction for admins), a subsequent message from an unblocked author
--      DOES emit notification UPDATE to wake the dot; for an admin blocked by
--      the prior author (admin exception), the dot was already lit so 0 frames.
--   6. An unread row older than 30 days bumped back into the 30-day window
--      emits notification UPDATE.
--   7. Undo (supabase/undo/20261218210000.sql) restores prior UPDATE fan-out.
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

create temp table pg_temp.seen_ids (id uuid primary key);

create function pg_temp.mark_baseline() returns void language plpgsql as $$
begin
  insert into pg_temp.seen_ids (id)
  select m.id from realtime.messages m
  on conflict do nothing;
end;
$$;

create function pg_temp.notif_frames(for_member uuid, wanted_op text default null)
returns integer
language sql as $$
  select count(*)::integer
    from realtime.messages m
   where m.topic = 'member:' || for_member::text
     and m.extension = 'broadcast'
     and m.private is true
     and m.event = 'notification'
     and (wanted_op is null or m.payload ->> 'op' = wanted_op)
     and not exists (select 1 from pg_temp.seen_ids s where s.id = m.id);
$$;

create function pg_temp.thread_member_frames(for_member uuid, wanted_op text default null)
returns integer
language sql as $$
  select count(*)::integer
    from realtime.messages m
   where m.topic = 'member:' || for_member::text
     and m.extension = 'broadcast'
     and m.private is true
     and m.event = 'thread_member'
     and (wanted_op is null or m.payload ->> 'op' = wanted_op)
     and not exists (select 1 from pg_temp.seen_ids s where s.id = m.id);
$$;

-- Fixtures:
--   m1 (sender 1), m2 (sender 2), m3 (recipient), m4 (muted), m5 (paused),
--   m6 (blocker of m1), m7 (blocked by m1), m8 (admin blocked by m1),
--   m9 (admin who blocked m1)
insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, is_admin) values
  ('71300000-0000-0000-0000-000000000001', 'peer', 'active',    'Sender One', '19997130001', '1980-01-01', 'T1–T6', 'CA', false),
  ('71300000-0000-0000-0000-000000000002', 'peer', 'active',    'Sender Two', '19997130002', '1980-01-01', 'T1–T6', 'CA', false),
  ('71300000-0000-0000-0000-000000000003', 'peer', 'active',    'Reader',     '19997130003', '1980-01-01', 'T1–T6', 'CA', false),
  ('71300000-0000-0000-0000-000000000004', 'peer', 'active',    'Muted',      '19997130004', '1980-01-01', 'T1–T6', 'CA', false),
  ('71300000-0000-0000-0000-000000000005', 'peer', 'suspended', 'Paused',     '19997130005', '1980-01-01', 'T1–T6', 'CA', false),
  ('71300000-0000-0000-0000-000000000006', 'peer', 'active',    'Blocker',    '19997130006', '1980-01-01', 'T1–T6', 'CA', false),
  ('71300000-0000-0000-0000-000000000007', 'peer', 'active',    'Blocked',    '19997130007', '1980-01-01', 'T1–T6', 'CA', false),
  ('71300000-0000-0000-0000-000000000008', 'peer', 'active',    'Admin Seen', '19997130008', '1980-01-01', 'T1–T6', 'CA', true),
  ('71300000-0000-0000-0000-000000000009', 'peer', 'active',    'Admin Blk',  '19997130009', '1980-01-01', 'T1–T6', 'CA', true);

insert into public.chat_threads (id, kind, name) values
  ('71301000-0000-0000-0000-000000000001', 'group', 'Badge Wake Group');

insert into public.chat_thread_members (thread_id, member_id)
select '71301000-0000-0000-0000-000000000001'::uuid,
       ('71300000-0000-0000-0000-00000000000' || g)::uuid
  from generate_series(1, 9) g;

insert into public.chat_thread_mutes (thread_id, member_id) values
  ('71301000-0000-0000-0000-000000000001', '71300000-0000-0000-0000-000000000004');

insert into public.member_blocks (blocker_id, blocked_id) values
  ('71300000-0000-0000-0000-000000000006', '71300000-0000-0000-0000-000000000001'), -- m6 blocked m1
  ('71300000-0000-0000-0000-000000000001', '71300000-0000-0000-0000-000000000007'), -- m1 blocked m7
  ('71300000-0000-0000-0000-000000000001', '71300000-0000-0000-0000-000000000008'), -- m1 blocked admin m8
  ('71300000-0000-0000-0000-000000000009', '71300000-0000-0000-0000-000000000001'); -- admin m9 blocked m1

-- ----------------------------------------- 1. First unread (0 -> 1)
select pg_temp.mark_baseline();

insert into public.chat_messages (id, thread_id, author_id, body) values
  ('71302000-0000-0000-0000-000000000001', '71301000-0000-0000-0000-000000000001', '71300000-0000-0000-0000-000000000001', 'First');

do $$
declare
  b record;
begin
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000001') = 0, 'own message emits 0 notification frames to sender');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000002', 'INSERT') = 1, 'message #1 wakes m2 via INSERT');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000003', 'INSERT') = 1, 'message #1 wakes m3 via INSERT');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000004') = 0, 'muted member receives 0 notification frames');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000005') = 0, 'paused member receives 0 notification frames');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000006') = 0, 'blocker receives 0 notification frames');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000007') = 0, 'blocked non-admin receives 0 notification frames');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000008', 'INSERT') = 1, 'admin blocked by sender still wakes via INSERT (admin exception)');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000009') = 0, 'admin who blocked sender receives 0 notification frames');

  perform pg_temp.as_member('71300000-0000-0000-0000-000000000003'::uuid);
  select * into b from public.my_badge_counts();
  execute 'reset role';
  perform pg_temp.check_true(b.chat_unread = 1 and b.unseen = 1, 'm3 my_badge_counts shows chat_unread=1, unseen=1 after msg #1');
end;
$$;

-- ----------------------------------------- 2. Burst messages #2..#5 (same & different author)
select pg_temp.mark_baseline();

insert into public.chat_messages (id, thread_id, author_id, body) values
  ('71302000-0000-0000-0000-000000000002', '71301000-0000-0000-0000-000000000001', '71300000-0000-0000-0000-000000000001', 'Second (same author)');
insert into public.chat_messages (id, thread_id, author_id, body) values
  ('71302000-0000-0000-0000-000000000003', '71301000-0000-0000-0000-000000000001', '71300000-0000-0000-0000-000000000001', 'Third (same author)');
insert into public.chat_messages (id, thread_id, author_id, body) values
  ('71302000-0000-0000-0000-000000000004', '71301000-0000-0000-0000-000000000001', '71300000-0000-0000-0000-000000000002', 'Fourth (m2)');
insert into public.chat_messages (id, thread_id, author_id, body) values
  ('71302000-0000-0000-0000-000000000005', '71301000-0000-0000-0000-000000000001', '71300000-0000-0000-0000-000000000001', 'Fifth (m1)');

do $$
declare
  c integer;
begin
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000003') = 0, 'already-unread m3 receives 0 notification frames on messages #2..#5');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000008') = 0, 'already-unread admin m8 receives 0 notification frames on messages #2..#5');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000002') = 0, 'already-unread m2 receives 0 notification frames on messages #2..#5');
  -- m1, m6, m7, m9 had NO unread row from m1, so m2's message #4 wakes them once via INSERT (and #5 from m1 still skips them or updates 0).
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000001', 'INSERT') = 1 and pg_temp.notif_frames('71300000-0000-0000-0000-000000000001', 'UPDATE') = 0, 'm1 wakes once on m2''s first message');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000006', 'INSERT') = 1 and pg_temp.notif_frames('71300000-0000-0000-0000-000000000006', 'UPDATE') = 0, 'm6 wakes once when unblocked m2 writes');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000007', 'INSERT') = 1 and pg_temp.notif_frames('71300000-0000-0000-0000-000000000007', 'UPDATE') = 0, 'm7 wakes once when unblocked m2 writes');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000009', 'INSERT') = 1 and pg_temp.notif_frames('71300000-0000-0000-0000-000000000009', 'UPDATE') = 0, 'admin m9 wakes once when unblocked m2 writes');

  select count into c from public.notifications
   where member_id = '71300000-0000-0000-0000-000000000003'
     and tag = 'thread:71301000-0000-0000-0000-000000000001'
     and read_at is null;
  perform pg_temp.check_true(c = 5, 'notifications.count still tracks all 5 messages for the bell list');
end;
$$;

-- ----------------------------------------- 3. Read on another device clears dot, next message re-wakes
select pg_temp.mark_baseline();

do $$
declare
  b record;
begin
  perform pg_temp.as_member('71300000-0000-0000-0000-000000000003'::uuid);
  perform public.chat_mark_thread_read('71301000-0000-0000-0000-000000000001'::uuid);
  select * into b from public.my_badge_counts();
  execute 'reset role';

  perform pg_temp.check_true(b.chat_unread = 0 and b.unseen = 0, 'm3 my_badge_counts clears to 0 after reading');
  perform pg_temp.check_true(pg_temp.thread_member_frames('71300000-0000-0000-0000-000000000003', 'UPDATE') = 1, 'reading emits thread_member UPDATE to reader channel');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000003', 'UPDATE') = 1, 'reading emits notification UPDATE to reader channel');
end;
$$;

select pg_temp.mark_baseline();

insert into public.chat_messages (id, thread_id, author_id, body) values
  ('71302000-0000-0000-0000-000000000006', '71301000-0000-0000-0000-000000000001', '71300000-0000-0000-0000-000000000001', 'Sixth after m3 read');

do $$
begin
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000003', 'INSERT') = 1, 'next message after reading wakes m3 via INSERT');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000002') = 0, 'm2 (still unread) receives 0 frames');
end;
$$;

-- ----------------------------------------- 4. Bell opened (seen_at set) then new message re-lights bell
select pg_temp.mark_baseline();

do $$
declare
  b record;
begin
  perform pg_temp.as_member('71300000-0000-0000-0000-000000000003'::uuid);
  perform public.notifications_mark_seen();
  select * into b from public.my_badge_counts();
  execute 'reset role';

  perform pg_temp.check_true(b.chat_unread = 1 and b.unseen = 0, 'opening bell clears unseen while chat_unread stays 1');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000003', 'UPDATE') = 1, 'notifications_mark_seen emits notification UPDATE');
end;
$$;

select pg_temp.mark_baseline();

insert into public.chat_messages (id, thread_id, author_id, body) values
  ('71302000-0000-0000-0000-000000000007', '71301000-0000-0000-0000-000000000001', '71300000-0000-0000-0000-000000000001', 'Seventh after bell seen');

do $$
declare
  b record;
begin
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000003', 'UPDATE') = 1, 'message after opening bell emits UPDATE (seen_at non-null -> null)');
  perform pg_temp.as_member('71300000-0000-0000-0000-000000000003'::uuid);
  select * into b from public.my_badge_counts();
  execute 'reset role';
  perform pg_temp.check_true(b.chat_unread = 1 and b.unseen = 1, 'bell count returns to 1');
end;
$$;

select pg_temp.mark_baseline();

insert into public.chat_messages (id, thread_id, author_id, body) values
  ('71302000-0000-0000-0000-000000000008', '71301000-0000-0000-0000-000000000001', '71300000-0000-0000-0000-000000000001', 'Eighth while unseen again');

do $$
begin
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000003') = 0, 'message #8 while unseen again emits 0 frames');
end;
$$;

-- ----------------------------------------- 5. Post-block transition (blocked prior actor -> visible actor)
-- Fresh group with m1, m2, m3 (non-admin who will block m1), m7 (non-admin whom m1 will block),
-- m8 (admin whom m1 will block), m9 (admin who will block m1).
-- Start with NO blocks between them in this group (use three fresh members for clean state).
insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, is_admin) values
  ('71300000-0000-0000-0000-000000000010', 'peer', 'active', 'Later Blocker',  '19997130010', '1980-01-01', 'T1–T6', 'CA', false),
  ('71300000-0000-0000-0000-000000000011', 'peer', 'active', 'Later Blocked',  '19997130011', '1980-01-01', 'T1–T6', 'CA', false),
  ('71300000-0000-0000-0000-000000000012', 'peer', 'active', 'Later Admin',    '19997130012', '1980-01-01', 'T1–T6', 'CA', true),
  ('71300000-0000-0000-0000-000000000013', 'peer', 'active', 'Later Sender A', '19997130013', '1980-01-01', 'T1–T6', 'CA', false),
  ('71300000-0000-0000-0000-000000000014', 'peer', 'active', 'Later Sender B', '19997130014', '1980-01-01', 'T1–T6', 'CA', false);

insert into public.chat_threads (id, kind, name) values
  ('71301000-0000-0000-0000-000000000002', 'group', 'Post-Block Group');

insert into public.chat_thread_members (thread_id, member_id)
select '71301000-0000-0000-0000-000000000002'::uuid,
       ('71300000-0000-0000-0000-0000000000' || g)::uuid
  from generate_series(10, 14) g;

-- Sender A writes first: creates unread row with actor_id = Sender A for m10, m11, m12, m14
insert into public.chat_messages (id, thread_id, author_id, body) values
  ('71302000-0000-0000-0000-000000000010', '71301000-0000-0000-0000-000000000002', '71300000-0000-0000-0000-000000000013', 'Before block');

-- Now m10 blocks Sender A; Sender A blocks non-admin m11 AND admin m12.
insert into public.member_blocks (blocker_id, blocked_id) values
  ('71300000-0000-0000-0000-000000000010', '71300000-0000-0000-0000-000000000013'),
  ('71300000-0000-0000-0000-000000000013', '71300000-0000-0000-0000-000000000011'),
  ('71300000-0000-0000-0000-000000000013', '71300000-0000-0000-0000-000000000012');

-- Now unblocked Sender B writes in the group: updates existing unread row (actor_id: Sender A -> Sender B).
select pg_temp.mark_baseline();
insert into public.chat_messages (id, thread_id, author_id, body) values
  ('71302000-0000-0000-0000-000000000011', '71301000-0000-0000-0000-000000000002', '71300000-0000-0000-0000-000000000014', 'Unblocked follow-up');

do $$
begin
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000010', 'UPDATE') = 1, 'blocker m10 wakes when unblocked Sender B replaces blocked prior actor');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000011', 'UPDATE') = 1, 'blocked non-admin m11 wakes when unblocked Sender B replaces hidden prior actor');
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000012') = 0, 'admin m12 already saw Sender A (admin exception), so 0 redundant frames');
end;
$$;

-- ----------------------------------------- 6. Expired (>30d) unread row re-entering 30-day window
update public.notifications
   set created_at = now() - interval '35 days'
 where member_id = '71300000-0000-0000-0000-000000000003'
   and tag = 'thread:71301000-0000-0000-0000-000000000001'
   and read_at is null;

select pg_temp.mark_baseline();
insert into public.chat_messages (id, thread_id, author_id, body) values
  ('71302000-0000-0000-0000-000000000009', '71301000-0000-0000-0000-000000000001', '71300000-0000-0000-0000-000000000001', 'Re-enter 30d window');

do $$
begin
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000003', 'UPDATE') = 1, 'expired (>30d) row bumped back into 30-day window emits UPDATE');
end;
$$;

-- A sustained burst and a new burst both get a recovery wake.
do $$
declare
  recipient constant uuid := '71300000-0000-0000-0000-000000000003';
  thread constant uuid := '71301000-0000-0000-0000-000000000001';
  prior_count integer;
begin
  foreach prior_count in array array[9, 10] loop
    update public.notifications set count = prior_count,
      created_at = clock_timestamp() - case when prior_count = 9 then interval '1 second' else interval '40 seconds' end
      where member_id = recipient and thread_id = thread and read_at is null;
    perform pg_temp.mark_baseline();
    update public.notifications set count = count + 1, created_at = clock_timestamp()
      where member_id = recipient and thread_id = thread and read_at is null;
    perform pg_temp.check_true(pg_temp.notif_frames(recipient,'UPDATE') = 1,
      'recovery wake after count ' || prior_count);
  end loop;
end;
$$;

-- ----------------------------------------- 7. Verify undo restores prior UPDATE fan-out
\i supabase/undo/20261218210000.sql

select pg_temp.mark_baseline();
insert into public.chat_messages (id, thread_id, author_id, body) values
  ('71302000-0000-0000-0000-000000000012', '71301000-0000-0000-0000-000000000001', '71300000-0000-0000-0000-000000000001', 'After undo');

do $$
begin
  perform pg_temp.check_true(pg_temp.notif_frames('71300000-0000-0000-0000-000000000003', 'UPDATE') = 1, 'undo restores UPDATE fan-out on count increment');
end;
$$;

rollback;
