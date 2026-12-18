-- ============================================================================
-- An API key reaches what it was given, and nothing else (20261217230000)
-- ============================================================================
-- A program holding a key reads words other people wrote and must be assumed
-- to be steered by them, so every limit has to hold in the database. Each
-- step says what it expects; ERROR is expected where it says so.
--
--   docker run --rm -i --network host -e PGPASSWORD=postgres postgres:17-alpine \
--     psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f - < supabase/tests/api-keys.sql
--
-- Rolls back. Do not point it at the hosted project.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

insert into auth.users (id, instance_id, aud, role, email) values
  ('a0000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@example.test'),
  ('b0000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@example.test'),
  ('c0000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c@example.test');
insert into public.members (id, display_name, birth_date, level_range, state, is_admin) values
  ('a0000000-0000-0000-0000-00000000000a', 'The Admin', '1980-01-01', 'T1–T6', 'CA', true),
  ('b0000000-0000-0000-0000-00000000000b', 'Bea',       '1981-01-01', 'C5–C8', 'CA', false),
  ('c0000000-0000-0000-0000-00000000000c', 'Cal',       '1982-01-01', 'C5–C8', 'CA', false);

-- The admin's group, a group the admin is not in, and a direct conversation.
insert into public.chat_threads (id, kind, name, direct_key) values
  ('10000000-0000-0000-0000-000000000001', 'group', 'Review', null),
  ('10000000-0000-0000-0000-000000000002', 'group', 'Not the admin''s', null),
  ('10000000-0000-0000-0000-000000000003', 'direct', null,
   'a0000000-0000-0000-0000-00000000000a:b0000000-0000-0000-0000-00000000000b');
insert into public.chat_thread_members (thread_id, member_id) values
  ('10000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-00000000000a'),
  ('10000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-00000000000b'),
  ('10000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-00000000000b'),
  ('10000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-00000000000c'),
  ('10000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-00000000000a'),
  ('10000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-00000000000b');
insert into public.chat_messages (thread_id, author_id, body) values
  ('10000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-00000000000b', 'Please make the button bigger'),
  ('10000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-00000000000b', 'Secret plans'),
  ('10000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-00000000000b', 'Just between us');

insert into public.chat_rooms (id, name, description, category, sort_order, opened_at) values
  ('api-test-feedback', 'Feedback test', 'x', 'Other', 900, now()),
  ('api-test-other', 'Other test', 'x', 'Other', 901, now());
insert into public.chat_topics (id, room_id, title, author_id) values
  ('20000000-0000-0000-0000-000000000001', 'api-test-feedback', 'Dark mode please', 'b0000000-0000-0000-0000-00000000000b'),
  ('20000000-0000-0000-0000-000000000002', 'api-test-other', 'Not for the key', 'b0000000-0000-0000-0000-00000000000b');
insert into public.chat_posts (topic_id, author_id, body) values
  ('20000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-00000000000b', 'It hurts my eyes at night'),
  ('20000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-00000000000b', 'Elsewhere');

\echo ''
\echo '== 1. a member who is not an administrator cannot make a key (expect ERROR) =='
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-0000-0000-00000000000c","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
savepoint s1;
select public.admin_create_api_key('Nope', 'Nope', '[{"kind":"room","id":"api-test-feedback"}]');
rollback to savepoint s1;
reset role;

\echo ''
\echo '== 2. an administrator cannot give a key a group they are not in (expect ERROR) =='
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
savepoint s2;
select public.admin_create_api_key('Nope', 'Nope',
  '[{"kind":"group_chat","id":"10000000-0000-0000-0000-000000000002","can_write":true}]');
rollback to savepoint s2;

\echo ''
\echo '== 3. nor a direct conversation (expect ERROR) =='
savepoint s3;
select public.admin_create_api_key('Nope', 'Nope',
  '[{"kind":"group_chat","id":"10000000-0000-0000-0000-000000000003"}]');
rollback to savepoint s3;

\echo ''
\echo '== 4. the review group to write in and the feedback room to read (expect a key) =='
select made ->> 'key' as key, made ->> 'bot_id' as bot, made ->> 'id' as key_id
  from public.admin_create_api_key('Feature agent', 'Feature helper',
    '[{"kind":"group_chat","id":"10000000-0000-0000-0000-000000000001","can_write":true},
      {"kind":"room","id":"api-test-feedback","can_write":false}]') made \gset
select left(:'key', 8) as starts;
reset role;

\echo ''
\echo '== 5. its bot says so, is hidden, and joined the group with a notice =='
\echo '   expect: Feature helper (bot) | t | f | f | t | Added Feature helper (bot) to the group'
select m.display_name, m.is_bot, m.show_in_browse, m.show_on_map,
       exists (select 1 from public.chat_thread_members x
                where x.thread_id = '10000000-0000-0000-0000-000000000001' and x.member_id = m.id) as in_group,
       (select body from public.chat_messages
         where thread_id = '10000000-0000-0000-0000-000000000001' and notice = 'added') as notice
  from public.members m where m.id = :'bot';

\echo ''
\echo '== 6. nobody signs in as the bot (expect infinity) =='
select banned_until from auth.users where id = :'bot';

\echo ''
\echo '== 6b. admin stats count members, not bots (20261217233000; expect f | t | t) =='
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
select exists (select 1 from public.admin_member_search() s where s.id = :'bot') as listed,
       (select everyone from public.admin_member_counts()) as counted,
       (public.admin_club_stats('all') ->> 'members')::bigint as stats_members \gset
reset role;
select :'listed' as listed,
       :counted = (select count(*) from public.members where not is_bot) as counts_members_only,
       :stats_members = (select count(*) from public.members where status = 'active' and not is_bot)
         as stats_members_only;

-- From here on, a program: anon, with the key in its header.
select set_config('request.headers', json_build_object('x-club-api-key', :'key')::text, true) is not null as ok;
select set_config('request.jwt.claims', '{"role":"anon"}', true) is not null as ok;
set local role anon;

\echo ''
\echo '== 7. whoami names two things it reaches (expect 2) =='
select jsonb_array_length(public.api_whoami() -> 'access') as reaches;

\echo ''
\echo '== 8. it reads the review group, with who wrote what (expect Bea | Please make the button bigger) =='
select m ->> 'author_name' as author, m ->> 'body' as body
  from jsonb_array_elements(public.api_chat_messages('10000000-0000-0000-0000-000000000001')) m
 where m ->> 'notice' is null;

\echo ''
\echo '== 9. and no other group (expect ERROR, cannot read that chat) =='
savepoint s9;
select public.api_chat_messages('10000000-0000-0000-0000-000000000002');
rollback to savepoint s9;

\echo ''
\echo '== 10. and no direct conversation (expect ERROR) =='
savepoint s10;
select public.api_chat_messages('10000000-0000-0000-0000-000000000003');
rollback to savepoint s10;

\echo ''
\echo '== 11. it reads the feedback room and its posts (expect Dark mode please | 1) =='
select t ->> 'title' as title,
       jsonb_array_length(public.api_topic_posts((t ->> 'id')::uuid)) as posts
  from jsonb_array_elements(public.api_room_topics('api-test-feedback')) t;

\echo ''
\echo '== 12. but no other room, nor a topic in one (expect ERROR twice) =='
savepoint s12a;
select public.api_room_topics('api-test-other');
rollback to savepoint s12a;
savepoint s12b;
select public.api_topic_posts('20000000-0000-0000-0000-000000000002');
rollback to savepoint s12b;

\echo ''
\echo '== 13. read only means read only (expect ERROR twice) =='
savepoint s13a;
select public.api_create_topic('api-test-feedback', 'A new idea', 'From a program');
rollback to savepoint s13a;
savepoint s13b;
select public.api_send_post('20000000-0000-0000-0000-000000000001', 'From a program');
rollback to savepoint s13b;

\echo ''
\echo '== 14. it posts in the review group as its bot (expect t) =='
select (public.api_send_message('10000000-0000-0000-0000-000000000001', 'On it: a change is on tests') ->> 'id') as sent \gset
reset role;
select author_id = :'bot' as by_the_bot from public.chat_messages where id = :'sent';
set local role anon;

\echo ''
\echo '== 15. and afterwards the request is anon again, not the bot (expect t) =='
select auth.uid() is null as anon_again;

\echo ''
\echo '== 16. the key opens nothing outside the api functions (expect ERROR or 0) =='
savepoint s16;
select count(*) from public.chat_messages;
rollback to savepoint s16;

\echo ''
\echo '== 17. no key, or a wrong one, is refused (expect ERROR twice) =='
select set_config('request.headers', '{}', true) is not null as ok;
savepoint s17a;
select public.api_whoami();
rollback to savepoint s17a;
select set_config('request.headers', '{"x-club-api-key":"sciclub_not_a_real_key"}', true) is not null as ok;
savepoint s17b;
select public.api_whoami();
rollback to savepoint s17b;
select set_config('request.headers', json_build_object('x-club-api-key', :'key')::text, true) is not null as ok;
reset role;

\echo ''
\echo '== 18. an expired key is refused (expect ERROR) =='
savepoint s18;
update private.api_keys set expires_at = now() - interval '1 second' where id = :'key_id';
set local role anon;
select public.api_whoami();
rollback to savepoint s18;

\echo ''
\echo '== 19. a member cannot make themselves a bot (expect ERROR) =='
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-00000000000b","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
savepoint s19;
update public.members set is_bot = true, display_name = 'Bea (bot)', show_in_browse = false, show_on_map = false
 where id = 'b0000000-0000-0000-0000-00000000000b';
rollback to savepoint s19;
reset role;

\echo ''
\echo '== 20. a group that takes the bot out cuts the key off there (expect ERROR) =='
savepoint s20;
delete from public.chat_thread_members where member_id = :'bot';
select set_config('request.jwt.claims', '{"role":"anon"}', true) is not null as ok;
set local role anon;
select public.api_chat_messages('10000000-0000-0000-0000-000000000001');
rollback to savepoint s20;
reset role;

\echo ''
\echo '== 21. deleting the key cuts it off and takes the bot out of the group =='
\echo '   expect: f, then ERROR'
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
select public.admin_delete_api_key(:'key_id');
select jsonb_array_length(public.admin_api_keys()) as keys_left;
reset role;
select exists (select 1 from public.chat_thread_members where member_id = :'bot') as bot_still_in_a_group;
select set_config('request.jwt.claims', '{"role":"anon"}', true) is not null as ok;
set local role anon;
savepoint s21;
select public.api_whoami();
rollback to savepoint s21;

rollback;
