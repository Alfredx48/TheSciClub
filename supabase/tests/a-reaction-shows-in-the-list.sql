-- ============================================================================
-- A reaction shows in the conversation list (20261204160000)
-- ============================================================================
-- chat_my_threads gives the newest reaction in a conversation when it is
-- newer than the last message, as each member is allowed to see it: a
-- reaction from a member you blocked, or on a removed message, does not show,
-- and a message after the reaction takes its place. reacted_at cannot be
-- written by hand.
--
--   docker run --rm -i --network host -v "$PWD/supabase:/s:ro" -e PGPASSWORD=postgres \
--     postgres:17-alpine psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f /s/tests/a-reaction-shows-in-the-list.sql
--
-- Every check prints PASS or stops the script with FAIL. Rolls back. Do not
-- point it at the hosted project.
-- ============================================================================

\set ON_ERROR_STOP on
\pset pager off

begin;

insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state) values
  ('aaaaaaaa-1204-1400-0000-00000000000a', 'peer', 'active', 'Ana', '19991204141', '1980-01-01', 'T1–T6', 'CA'),
  ('bbbbbbbb-1204-1400-0000-00000000000b', 'peer', 'active', 'Bo',  '19991204142', '1981-01-01', 'T1–T6', 'CA'),
  ('cccccccc-1204-1400-0000-00000000000c', 'peer', 'active', 'Cy',  '19991204143', '1982-01-01', 'T1–T6', 'CA');

insert into public.chat_threads (id, kind, name, direct_key, created_by) values
  ('12041400-0000-0000-0002-000000000001', 'direct', null, 'aaaaaaaa-1204-1400-0000-00000000000a:bbbbbbbb-1204-1400-0000-00000000000b', 'aaaaaaaa-1204-1400-0000-00000000000a'),
  ('12041400-0000-0000-0002-000000000002', 'group', 'Three', null, 'aaaaaaaa-1204-1400-0000-00000000000a');
insert into public.chat_thread_members (thread_id, member_id) values
  ('12041400-0000-0000-0002-000000000001', 'aaaaaaaa-1204-1400-0000-00000000000a'),
  ('12041400-0000-0000-0002-000000000001', 'bbbbbbbb-1204-1400-0000-00000000000b'),
  ('12041400-0000-0000-0002-000000000002', 'aaaaaaaa-1204-1400-0000-00000000000a'),
  ('12041400-0000-0000-0002-000000000002', 'bbbbbbbb-1204-1400-0000-00000000000b'),
  ('12041400-0000-0000-0002-000000000002', 'cccccccc-1204-1400-0000-00000000000c');
-- Earlier than the transaction's now(), which every reaction here is stamped with.
insert into public.chat_messages (id, thread_id, author_id, body, created_at) values
  ('12041400-0000-0000-0003-000000000001', '12041400-0000-0000-0002-000000000001', 'bbbbbbbb-1204-1400-0000-00000000000b', 'Downloaded', now() - interval '1 hour'),
  ('12041400-0000-0000-0003-000000000002', '12041400-0000-0000-0002-000000000002', 'aaaaaaaa-1204-1400-0000-00000000000a', 'Hello all', now() - interval '1 hour');

create function pg_temp.check_true(ok boolean, label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create function pg_temp.as_member(member uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', member, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.row_of(thread uuid) returns table (emoji text, by_whom uuid, to_what text) language sql as $$
  select last_reaction, last_reaction_by, last_reaction_to from public.chat_my_threads() where id = thread;
$$;
grant execute on function pg_temp.check_true(boolean, text) to authenticated;
grant execute on function pg_temp.as_member(uuid) to authenticated;
grant execute on function pg_temp.row_of(uuid) to authenticated;

set local role authenticated;

\echo '== 1. Ana hearts Bo''s message: both lists say so =='
select pg_temp.as_member('aaaaaaaa-1204-1400-0000-00000000000a');
select public.chat_set_reaction('message', '12041400-0000-0000-0003-000000000001', '❤️');
select pg_temp.check_true((select emoji = '❤️' and by_whom = 'aaaaaaaa-1204-1400-0000-00000000000a' and to_what = 'Downloaded'
  from pg_temp.row_of('12041400-0000-0000-0002-000000000001')), 'Ana''s row shows her heart on "Downloaded"');
select pg_temp.as_member('bbbbbbbb-1204-1400-0000-00000000000b');
select pg_temp.check_true((select emoji = '❤️' from pg_temp.row_of('12041400-0000-0000-0002-000000000001')),
  'Bo''s row shows it too');

\echo '== 2. a reaction from a blocked member does not show =='
reset role;
insert into public.member_blocks (blocker_id, blocked_id) values
  ('aaaaaaaa-1204-1400-0000-00000000000a', 'cccccccc-1204-1400-0000-00000000000c');
set local role authenticated;
select pg_temp.as_member('cccccccc-1204-1400-0000-00000000000c');
select public.chat_set_reaction('message', '12041400-0000-0000-0003-000000000002', '😂');
select pg_temp.as_member('bbbbbbbb-1204-1400-0000-00000000000b');
select pg_temp.check_true((select emoji = '😂' and by_whom = 'cccccccc-1204-1400-0000-00000000000c'
  from pg_temp.row_of('12041400-0000-0000-0002-000000000002')), 'Bo sees Cy''s reaction in the group');
select pg_temp.as_member('aaaaaaaa-1204-1400-0000-00000000000a');
select pg_temp.check_true((select emoji is null from pg_temp.row_of('12041400-0000-0000-0002-000000000002')),
  'Ana, who blocked Cy, does not');

\echo '== 3. a cleared reaction, a removed message and a newer message hide it =='
select public.chat_set_reaction('message', '12041400-0000-0000-0003-000000000001', null);
select pg_temp.check_true((select emoji is null from pg_temp.row_of('12041400-0000-0000-0002-000000000001')),
  'a cleared reaction does not show');
select public.chat_set_reaction('message', '12041400-0000-0000-0003-000000000001', '👍');
reset role;
update public.chat_messages set removed_at = now() where id = '12041400-0000-0000-0003-000000000001';
set local role authenticated;
select pg_temp.check_true((select emoji is null from pg_temp.row_of('12041400-0000-0000-0002-000000000001')),
  'a reaction on a removed message does not show');
reset role;
update public.chat_messages set removed_at = null where id = '12041400-0000-0000-0003-000000000001';
insert into public.chat_messages (thread_id, author_id, body, created_at) values
  ('12041400-0000-0000-0002-000000000001', 'bbbbbbbb-1204-1400-0000-00000000000b', 'Thanks', now() + interval '1 minute');
set local role authenticated;
select pg_temp.check_true((select emoji is null from pg_temp.row_of('12041400-0000-0000-0002-000000000001')),
  'a message after the reaction takes its place');

\echo '== 4. reacted_at cannot be set by hand =='
reset role;
update public.chat_message_reactions set reacted_at = now() + interval '1 day'
 where target_id = '12041400-0000-0000-0003-000000000001';
select pg_temp.check_true((select reacted_at = now() from public.chat_message_reactions
  where target_id = '12041400-0000-0000-0003-000000000001'), 'the trigger keeps the time it stamped');

rollback;
