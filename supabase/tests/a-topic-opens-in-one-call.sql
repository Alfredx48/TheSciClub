-- ============================================================================
-- A topic opens in one call, and its posts carry their numbers (20261213100000,
-- 20261215210000)
-- ============================================================================
-- chat_topic_open and chat_post_numbers say what chat_topic_for,
-- chat_topic_viewed_by_me, chat_post_scores and chat_post_view_counts say, and
-- nothing about a room the reader may not read, even for a row made up and
-- sent to it. Local throwaway database; everything is rolled back.

begin;

insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, city, is_admin)
values
  ('aaaaaaaa-b130-0000-0000-00000000000a', 'peer', 'active', 'Probe reader', '19990013b01', '1980-01-01', 'T1–T6', 'CA', 'Oakland', false),
  ('aaaaaaaa-b130-0000-0000-00000000000b', 'peer', 'active', 'Probe writer', '19990013b02', '1980-01-01', 'T1–T6', 'CA', 'Oakland', false),
  ('aaaaaaaa-b130-0000-0000-00000000000c', 'peer', 'active', 'Probe liker', '19990013b03', '1980-01-01', 'T1–T6', 'CA', 'Oakland', false);
insert into public.chat_rooms (id, name, description, category, sort_order, opened_at)
values ('probe-open-b130', 'Probe open', 'Probe', 'Other', 991, now()),
       ('probe-closed-b130', 'Probe closed', 'Probe', 'Other', 992, null);
insert into public.chat_topics (id, room_id, title, author_id, created_at, last_post_at)
values ('bbbbbbbb-b130-0000-0000-000000000001', 'probe-open-b130', 'Open question', 'aaaaaaaa-b130-0000-0000-00000000000b', now() - interval '2 hours', now()),
       ('bbbbbbbb-b130-0000-0000-000000000002', 'probe-closed-b130', 'Closed question', 'aaaaaaaa-b130-0000-0000-00000000000b', now() - interval '2 hours', now());
alter table public.chat_posts disable trigger chat_posts_speed_limit;
insert into public.chat_posts (id, topic_id, author_id, body, created_at)
values ('cccccccc-b130-0000-0000-000000000001', 'bbbbbbbb-b130-0000-0000-000000000001', 'aaaaaaaa-b130-0000-0000-00000000000b', 'Open question', now() - interval '2 hours'),
       ('cccccccc-b130-0000-0000-000000000002', 'bbbbbbbb-b130-0000-0000-000000000001', 'aaaaaaaa-b130-0000-0000-00000000000c', 'An answer', now() - interval '1 hour'),
       ('cccccccc-b130-0000-0000-000000000003', 'bbbbbbbb-b130-0000-0000-000000000002', 'aaaaaaaa-b130-0000-0000-00000000000b', 'Closed question', now() - interval '2 hours');
alter table public.chat_posts enable trigger chat_posts_speed_limit;
insert into public.chat_post_likes (post_id, member_id)
values ('cccccccc-b130-0000-0000-000000000001', 'aaaaaaaa-b130-0000-0000-00000000000c'),
       ('cccccccc-b130-0000-0000-000000000003', 'aaaaaaaa-b130-0000-0000-00000000000c');
insert into public.chat_post_downvotes (post_id, member_id)
values ('cccccccc-b130-0000-0000-000000000002', 'aaaaaaaa-b130-0000-0000-00000000000a');
insert into public.chat_topic_reads (topic_id, member_id, last_read_at)
values ('bbbbbbbb-b130-0000-0000-000000000001', 'aaaaaaaa-b130-0000-0000-00000000000a', now() - interval '90 minutes');

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-b130-0000-0000-00000000000a","role":"authenticated"}', true) is not null as ok;
set local role authenticated;

\echo '1. the open topic in one call: expect same = t, my_last_read_at set, viewed_by_me = t, 2 posts numbered'
select (o.id, o.room_id, o.title, o.author_id, o.reply_count, o.view_count, o.unread, o.is_question)
         = (f.id, f.room_id, f.title, f.author_id, f.reply_count, f.view_count, f.unread, f.is_question) as same,
       o.my_last_read_at is not null as my_last_read_at,
       o.viewed_by_me = public.chat_topic_viewed_by_me(o.id) and o.viewed_by_me as viewed_by_me,
       (select count(*) from jsonb_object_keys(o.numbers)) as posts_numbered
  from public.chat_topic_open('bbbbbbbb-b130-0000-0000-000000000001') o,
       public.chat_topic_for('bbbbbbbb-b130-0000-0000-000000000001') f;

\echo '2. a closed room''s topic: expect 0 rows'
select count(*) as closed_topic_rows from public.chat_topic_open('bbbbbbbb-b130-0000-0000-000000000002');

\echo '3. the numbers agree with chat_post_scores and chat_post_view_counts: expect agree = t twice'
select n.post_id = 'cccccccc-b130-0000-0000-000000000001' as opening,
       n.score = s.score and n.my_vote = s.my_vote and n.boost is null and n.views = v.view_count as agree,
       n.score, n.my_vote, n.views, n.seen
  from public.chat_post_numbers(array['cccccccc-b130-0000-0000-000000000001', 'cccccccc-b130-0000-0000-000000000002']::uuid[]) n
  join public.chat_post_scores(array['cccccccc-b130-0000-0000-000000000001', 'cccccccc-b130-0000-0000-000000000002']::uuid[]) s
    on s.post_id = n.post_id
  join public.chat_post_view_counts(array['cccccccc-b130-0000-0000-000000000001', 'cccccccc-b130-0000-0000-000000000002']::uuid[]) v
    on v.post_id = n.post_id
 order by 1 desc;

\echo '4. a post in a closed room, asked for by id: expect 0 rows'
select count(*) as closed_post_rows from public.chat_post_numbers(array['cccccccc-b130-0000-0000-000000000003']::uuid[]);

reset role;
\echo '5. the reader blocks the one who wrote the answer: expect 1 post numbered, the answer not among them'
insert into public.member_blocks (blocker_id, blocked_id)
values ('aaaaaaaa-b130-0000-0000-00000000000a', 'aaaaaaaa-b130-0000-0000-00000000000c');
set local role authenticated;
select (select count(*) from jsonb_object_keys(o.numbers)) as posts_numbered,
       not (o.numbers ? 'cccccccc-b130-0000-0000-000000000002') as answer_left_out
  from public.chat_topic_open('bbbbbbbb-b130-0000-0000-000000000001') o;

reset role;
\echo '6. signed out: expect ERROR (permission denied) for both'
set local role anon;
savepoint s5;
select public.chat_topic_open('bbbbbbbb-b130-0000-0000-000000000001');
rollback to savepoint s5;
savepoint s5b;
select public.chat_post_numbers(array[]::uuid[]);
rollback to savepoint s5b;
reset role;

rollback;
