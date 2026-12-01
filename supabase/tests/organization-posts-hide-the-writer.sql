-- ============================================================================
-- An organization's post never names its writer (20261201160000)
-- ============================================================================
-- Posting as an organization (20261129195000) kept the writer in author_id,
-- so Home and any member reading chat_topics or chat_posts learned who wrote
-- it. Now the topic and its opening post have no author_id, as an anonymous
-- one; the writer alone can find it is theirs, and still edits it and hears
-- of replies. A mention in it is named for the organization. A reply cannot
-- be made as an organization, nor a named post.
--
--   psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/organization-posts-hide-the-writer.sql
--
-- Rolls back.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, city, is_admin, username) values
  ('aaaaaaaa-1201-0000-0000-0000000000a1', 'peer', 'active', 'Probe org writer', '19991201601', '1980-01-01', 'C5–C8', 'CA', 'Oakland', false, 'probeorgwriter'),
  ('bbbbbbbb-1201-0000-0000-0000000000b1', 'peer', 'active', 'Probe reader',     '19991201602', '1981-01-01', 'C5–C8', 'CA', 'Oakland', false, 'probeorgreader'),
  ('cccccccc-1201-0000-0000-0000000000c1', 'peer', 'active', 'Probe admin',      '19991201603', '1982-01-01', 'C5–C8', 'CA', 'Oakland', true,  'probeorgadmin');
insert into public.organizations (id, short_code, name, city) values
  ('dddddddd-1201-0000-0000-0000000000d1', 'PRBW', 'Probe Wheelers', 'Oakland');
insert into public.organization_representatives (organization_id, member_id) values
  ('dddddddd-1201-0000-0000-0000000000d1', 'aaaaaaaa-1201-0000-0000-0000000000a1');
insert into public.push_subscriptions (member_id, endpoint, p256dh, auth) values
  ('bbbbbbbb-1201-0000-0000-0000000000b1', 'apns:sandbox:b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1', null, null);
create temporary table probe (key text primary key, id uuid);
grant all on probe to authenticated;

\echo ''
\echo '== 1. the writer posts as the organization, naming the reader: no author on the topic or the post (expect t | t | t | t) =='
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-1201-0000-0000-0000000000a1","role":"authenticated"}', true) is not null as ok;
insert into probe values ('topic', public.chat_create_topic_as_organization(
  'general', 'Probe club ride', 'Ride with us, @probeorgreader', 'dddddddd-1201-0000-0000-0000000000d1'));
reset role;
select t.author_id is null as topic_nameless,
       p.author_id is null as post_nameless,
       p.organization_author_id = 'dddddddd-1201-0000-0000-0000000000d1' as the_organizations,
       (select a.member_id = 'aaaaaaaa-1201-0000-0000-0000000000a1' from private.chat_anonymous_posts a where a.post_id = p.id) as writer_kept
  from public.chat_topics t join public.chat_posts p on p.topic_id = t.id
 where t.id = (select id from probe where key = 'topic');

\echo ''
\echo '== 2. a member reads the topic, its post, Home and the opening posts: the writer is nowhere (expect 0 | 0 | 0 | t) =='
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-1201-0000-0000-0000000000b1","role":"authenticated"}', true) is not null as ok;
select (select count(*) from public.chat_topics
         where id = (select id from probe where key = 'topic') and author_id = 'aaaaaaaa-1201-0000-0000-0000000000a1') as topics_naming,
       (select count(*) from public.chat_posts
         where topic_id = (select id from probe where key = 'topic') and author_id = 'aaaaaaaa-1201-0000-0000-0000000000a1') as posts_naming,
       (select count(*) from public.chat_anonymous_writers((select id from probe where key = 'topic'))) as writers_told,
       (select o.organization_author_id = 'dddddddd-1201-0000-0000-0000000000d1'
          from public.chat_topic_opening_posts(array[(select id from probe where key = 'topic')]) o) as opening_says_organization;
\echo '-- Home (expect f | t): nothing in the feed names the writer, and its opening post names the organization'
select position('aaaaaaaa-1201-0000-0000-0000000000a1' in f::text) > 0 as feed_names_writer,
       coalesce(bool_or(c -> 'opening' -> 0 ->> 'organization_author_id' = 'dddddddd-1201-0000-0000-0000000000d1'), false) as card_says_organization
  from public.home_feed('all', 'new', 100) f
  left join lateral jsonb_array_elements(f) c on c ->> 'id' = (select id::text from probe where key = 'topic')
 group by f;

\echo ''
\echo '== 3. the mention: the bell and the push name the organization, not the writer (expect Probe Wheelers twice) =='
reset role;
select public.notifications_record('mention', jsonb_build_object(
  'id', (select p.id from public.chat_posts p where p.topic_id = (select id from probe where key = 'topic')),
  'at', (select m.created_at from public.chat_post_mentions m join public.chat_posts p on p.id = m.post_id
          where p.topic_id = (select id from probe where key = 'topic') limit 1))) is not null as recorded;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-1201-0000-0000-0000000000b1","role":"authenticated"}', true) is not null as ok;
select actor_name from public.my_notifications() where kind = 'mention' and place = 'Probe club ride';
reset role;
select o.actor_name from private.push_owed_every(
  (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_notify_secret'),
  'mention', jsonb_build_object(
    'id', (select p.id from public.chat_posts p where p.topic_id = (select id from probe where key = 'topic')),
    'at', (select m.created_at from public.chat_post_mentions m join public.chat_posts p on p.id = m.post_id
            where p.topic_id = (select id from probe where key = 'topic') limit 1))) o
 where o.endpoint like 'apns:sandbox:b1b1%';

\echo ''
\echo '== 4. the writer still knows it is theirs and edits it (expect 1, 1 | t) =='
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-1201-0000-0000-0000000000a1","role":"authenticated"}', true) is not null as ok;
select count(*) as mine from public.chat_anonymous_writers((select id from probe where key = 'topic'));
select public.chat_edit_post((select p.id from public.chat_posts p where p.topic_id = (select id from probe where key = 'topic')), 'Ride with us on Sunday');
select count(*) as edited, bool_and(author_id is null) as still_nameless from public.chat_posts
 where topic_id = (select id from probe where key = 'topic') and body = 'Ride with us on Sunday';

\echo ''
\echo '== 5. a reply as the organization, named or not, is refused (expect ERROR: You cannot post as twice, then ERROR: Only a new topic) =='
savepoint s5;
insert into public.chat_posts (topic_id, author_id, body, organization_author_id)
values ((select id from probe where key = 'topic'), 'aaaaaaaa-1201-0000-0000-0000000000a1', 'named', 'dddddddd-1201-0000-0000-0000000000d1');
rollback to savepoint s5;
savepoint s5b;
insert into public.chat_posts (topic_id, author_id, body, anonymous, organization_author_id, reply_to)
values ((select id from probe where key = 'topic'), null, 'reply', true, 'dddddddd-1201-0000-0000-0000000000d1',
        (select p.id from public.chat_posts p where p.topic_id = (select id from probe where key = 'topic')));
rollback to savepoint s5b;
savepoint s5c;
insert into public.chat_posts (topic_id, author_id, body, anonymous, organization_author_id)
values ((select id from probe where key = 'topic'), null, 'second', true, 'dddddddd-1201-0000-0000-0000000000d1');
rollback to savepoint s5c;

\echo ''
\echo '== 6. a member who does not speak for it cannot post as it (expect ERROR: You cannot post as this organization) =='
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-1201-0000-0000-0000000000b1","role":"authenticated"}', true) is not null as ok;
savepoint s6;
select public.chat_create_topic_as_organization('general', 'Probe not mine', 'x', 'dddddddd-1201-0000-0000-0000000000d1');
rollback to savepoint s6;

\echo ''
\echo '== 7. an administrator sees the organization, not the writer (expect 0 | t) =='
select set_config('request.jwt.claims', '{"sub":"cccccccc-1201-0000-0000-0000000000c1","role":"authenticated"}', true) is not null as ok;
select (select count(*) from public.chat_anonymous_writers((select id from probe where key = 'topic'))) as writers_told,
       (select bool_and(author_id is null) from public.chat_posts where topic_id = (select id from probe where key = 'topic')) as nameless;

\echo ''
\echo '== 8. a post made before this fix is moved over: no author, the writer kept (expect t | t | t) =='
reset role;
insert into public.chat_topics (id, room_id, title, author_id) values
  ('eeeeeeee-1201-0000-0000-0000000000e1', 'general', 'Probe old org post', 'aaaaaaaa-1201-0000-0000-0000000000a1');
alter table public.chat_posts disable trigger check_organization_post_author;
insert into public.chat_posts (id, topic_id, author_id, body, organization_author_id) values
  ('eeeeeeee-1201-0000-0000-0000000000e2', 'eeeeeeee-1201-0000-0000-0000000000e1', 'aaaaaaaa-1201-0000-0000-0000000000a1', 'old', 'dddddddd-1201-0000-0000-0000000000d1');
alter table public.chat_posts enable trigger check_organization_post_author;
-- What the migration does to them.
insert into private.chat_anonymous_topics (topic_id, member_id)
select t.id, t.author_id from public.chat_topics t
  join public.chat_posts p on p.topic_id = t.id and p.organization_author_id is not null
 where t.author_id is not null and t.author_id = p.author_id on conflict do nothing;
insert into private.chat_anonymous_posts (post_id, member_id)
select p.id, p.author_id from public.chat_posts p
 where p.organization_author_id is not null and p.author_id is not null on conflict do nothing;
update public.chat_topics t set author_id = null, anonymous = true
 where exists (select 1 from public.chat_posts p where p.topic_id = t.id and p.organization_author_id is not null);
update public.chat_posts p set author_id = null, anonymous = true where p.organization_author_id is not null;
select (select author_id is null from public.chat_topics where id = 'eeeeeeee-1201-0000-0000-0000000000e1') as topic_nameless,
       (select author_id is null from public.chat_posts where id = 'eeeeeeee-1201-0000-0000-0000000000e2') as post_nameless,
       private.chat_post_writer('eeeeeeee-1201-0000-0000-0000000000e2') = 'aaaaaaaa-1201-0000-0000-0000000000a1' as writer_kept;

rollback;
