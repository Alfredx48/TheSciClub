-- ============================================================================
-- Share links say who shared them (20261128100000)
-- ============================================================================
-- The owner, 2026-11-28: "track on admin who clicks the create email or share
-- button, which creates a special link, and who ends up coming in through
-- those links … also have a leaderboard of who brings in the most people".
-- Read every answer against its expect line:
--
--   1. only a member makes a ref, only an administrator one for Create email,
--      and a ref goes only to a page in the club; the same thing shared again
--      with the same button keeps its ref, and another button gets another
--   2. presses are kept on one's own link only, and two in a breath are one
--   3. somebody signed out is counted and held; a new member holding the ref
--      joined through it; a member three days away came back; the sharer's
--      own opening is not counted
--   4. only administrators read the board, who made a Create email and the
--      share link a member joined through; the
--      tables are not readable at all
--
--   docker run --rm -i --network host -e PGPASSWORD=postgres postgres:17-alpine \
--     psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f - < supabase/tests/share-links.sql
--
-- One transaction, rolled back; each expected refusal in its own savepoint.
-- Never against the hosted project.
-- ============================================================================

\set ON_ERROR_STOP off
\set VERBOSITY terse
\pset pager off
\pset null '<null>'

begin;

-- ------------------------------------------------------------------ set-up --
-- 01 an administrator who shares; 02 joins today; 03 a member of 40 days,
-- not seen in the last three.
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at) values
  ('bbbbbbbb-1128-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'sharer1128@probe.test', now(), now() - interval '90 days'),
  ('bbbbbbbb-1128-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'joiner1128@probe.test', now(), now()),
  ('bbbbbbbb-1128-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'away1128@probe.test', now(), now() - interval '40 days');

insert into public.members (id, type, status, display_name, username, birth_date, level_range, state, is_admin, created_at) values
  ('bbbbbbbb-1128-0000-0000-000000000001', 'peer', 'active', 'Sharer Probe', 'probe.sharer1128', '1980-01-01', 'T1–T6', 'CA', true, now() - interval '90 days'),
  ('bbbbbbbb-1128-0000-0000-000000000002', 'peer', 'active', 'Joiner Probe', 'probe.joiner1128', '1980-01-01', 'T1–T6', 'CA', false, now()),
  ('bbbbbbbb-1128-0000-0000-000000000003', 'peer', 'active', 'Away Probe', 'probe.away1128', '1980-01-01', 'T1–T6', 'CA', false, now() - interval '40 days');

create temp table probe_ref (ref text);
grant all on probe_ref to authenticated, anon;

-- ========================================================== 1. making =======
select set_config('request.jwt.claims',
  '{"sub":"bbbbbbbb-1128-0000-0000-000000000001","role":"authenticated"}', true) is not null as ok;
set local role authenticated;

\echo '== 1a. the administrator shares a post (expect a 12-letter ref, the same twice, another for Share elsewhere) =='
insert into probe_ref select public.share_link('post', 'post-1128', '/chat/rooms/r/topics/t', 'A post');
select length(ref) = 12 as twelve,
       public.share_link('post', 'post-1128', '/chat/rooms/r/topics/t', null) = ref as same,
       public.share_link('post', 'post-1128', '/chat/rooms/r/topics/t', null, 'share') <> ref as another
  from probe_ref;

\echo '== 1b. a link to somewhere else (expect: A link goes to a page in the club) =='
savepoint s;
select public.share_link('post', 'p', 'https://elsewhere.example/', null);
rollback to savepoint s;

reset role;
select set_config('request.jwt.claims',
  '{"sub":"bbbbbbbb-1128-0000-0000-000000000003","role":"authenticated"}', true) is not null as ok;
set local role authenticated;

\echo '== 1c. a member who is not an administrator makes a Create email (expect: Only an administrator asks a member to come back) =='
savepoint s;
select public.share_link('ask', 'bbbbbbbb-1128-0000-0000-000000000002', '/me', null, 'email');
rollback to savepoint s;

-- ========================================================== 2. presses ======
\echo '== 2a. a member presses another member''s link (expect no error, and nothing kept: 2b says 2) =='
select public.share_link_tapped(ref) from probe_ref;

reset role;
select set_config('request.jwt.claims',
  '{"sub":"bbbbbbbb-1128-0000-0000-000000000001","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
select public.share_link_tapped(ref) from probe_ref;
select public.share_link_tapped(ref) from probe_ref;
select public.share_link_tapped(public.share_link('post', 'post-1128', '/chat/rooms/r/topics/t', null, 'share'));
reset role;

\echo '== 2b. copy, copy at once, share (expect 2) =='
select count(*) as presses
  from public.share_link_taps t join public.share_links l on l.id = t.link_id
 where l.member_id = 'bbbbbbbb-1128-0000-0000-000000000001';

-- ========================================================== 3. openings =====
\echo '== 3a. signed out (expect held) =='
select set_config('request.jwt.claims', '{"role":"anon"}', true) is not null as ok;
set local role anon;
select public.share_link_opened(ref, true) as came from probe_ref;
reset role;

\echo '== 3b. the sharer, the new member with the ref held, and the member away (expect own, joined, returned) =='
select set_config('request.jwt.claims',
  '{"sub":"bbbbbbbb-1128-0000-0000-000000000001","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
select public.share_link_opened(ref, true) as sharer from probe_ref;
reset role;
select set_config('request.jwt.claims',
  '{"sub":"bbbbbbbb-1128-0000-0000-000000000002","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
select public.share_link_opened(ref, false) as joiner from probe_ref;
reset role;
select set_config('request.jwt.claims',
  '{"sub":"bbbbbbbb-1128-0000-0000-000000000003","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
select public.share_link_opened(ref, true) as away from probe_ref;

-- ========================================================== 4. reading ======
\echo '== 4a. a member reads the board, who made a Create email, and the table (expect four refusals) =='
savepoint s;
select public.admin_share_board();
rollback to savepoint s;
savepoint s;
select public.admin_member_asks('bbbbbbbb-1128-0000-0000-000000000003');
rollback to savepoint s;
savepoint s;
select public.admin_member_share_join('bbbbbbbb-1128-0000-0000-000000000002');
rollback to savepoint s;
savepoint s;
select count(*) from public.share_links;
rollback to savepoint s;
reset role;

\echo '== 4b. the administrator reads how the new member joined (expect Sharer Probe, post, copy) =='
select set_config('request.jwt.claims',
  '{"sub":"bbbbbbbb-1128-0000-0000-000000000001","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
select j -> 'by' ->> 'name' as sharer, j ->> 'kind' as kind, j ->> 'how' as how
  from public.admin_member_share_join('bbbbbbbb-1128-0000-0000-000000000002') j;
reset role;

\echo '== 4b2. the administrator reads the board (expect joined 1, cameBack 1, shares 2; Copy link on a post: joined 1, came back 1) =='
select set_config('request.jwt.claims',
  '{"sub":"bbbbbbbb-1128-0000-0000-000000000001","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
select b ->> 'joined' as joined, b ->> 'cameBack' as came_back, b ->> 'shares' as shares
  from jsonb_array_elements(public.admin_share_board() -> 'board') b
 where b ->> 'id' = 'bbbbbbbb-1128-0000-0000-000000000001';
select u ->> 'joined' as joined, u ->> 'cameBack' as came_back
  from jsonb_array_elements(public.admin_share_board() -> 'buttons') u
 where u ->> 'button' = 'post:copy';
reset role;

rollback;
