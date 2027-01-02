-- ============================================================================
-- Rollouts, lifecycle and groups, surveys, and the Monday email
-- (20261201110000 to 20261201140000): who can do what, and the counting
-- ============================================================================
--   docker run --rm -i --network host -e PGPASSWORD=postgres postgres:17-alpine \
--     psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f - < supabase/tests/rollouts-surveys-groups-digest.sql
--
-- Rolls back. Do not point it at the hosted project.
-- ============================================================================

\set ON_ERROR_STOP off
\set QUIET on
\pset pager off

begin;

-- Z administrator; M member (joined 60 days ago); N new member (5 days);
-- S suspended; F joined as family; 100 more members for the rollout share.
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at)
select id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', email, now(), made
  from (values
    ('ffffffff-f1f1-0000-0000-00000000000f'::uuid, 'z@tools.test', now() - interval '400 days'),
    ('aaaaaaaa-f1f1-0000-0000-00000000000a'::uuid, 'm@tools.test', now() - interval '60 days'),
    ('bbbbbbbb-f1f1-0000-0000-00000000000b'::uuid, 'n@tools.test', now() - interval '5 days'),
    ('cccccccc-f1f1-0000-0000-00000000000c'::uuid, 's@tools.test', now() - interval '60 days'),
    ('dddddddd-f1f1-0000-0000-00000000000d'::uuid, 'f@tools.test', now() - interval '60 days')
  ) v(id, email, made);
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at)
select ('eeeeeeee-f1f1-0000-0000-' || lpad(n::text, 12, '0'))::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'p' || n || '@tools.test', now(), now() - interval '400 days'
  from generate_series(1, 100) n;

insert into public.members
  (id, type, status, display_name, phone, birth_date, level_range, state, is_admin, injury_type, created_at)
values
  ('ffffffff-f1f1-0000-0000-00000000000f', 'peer', 'active',    'Tools Z', '19990f10001', '1980-01-01', 'T1–T6', 'CA', true,  null,     now() - interval '400 days'),
  ('aaaaaaaa-f1f1-0000-0000-00000000000a', 'peer', 'active',    'Tools M', '19990f10002', '1980-01-01', 'T1–T6', 'CA', false, null,     now() - interval '60 days'),
  ('bbbbbbbb-f1f1-0000-0000-00000000000b', 'peer', 'active',    'Tools N', '19990f10003', '1980-01-01', 'T1–T6', 'CA', false, null,     now() - interval '5 days'),
  ('cccccccc-f1f1-0000-0000-00000000000c', 'peer', 'suspended', 'Tools S', '19990f10004', '1980-01-01', 'T1–T6', 'CA', false, null,     now() - interval '60 days'),
  ('dddddddd-f1f1-0000-0000-00000000000d', 'peer', 'active',    'Tools F', '19990f10005', '1980-01-01', 'T1–T6', 'CA', false, 'family', now() - interval '60 days');
insert into public.members
  (id, type, status, display_name, phone, birth_date, level_range, state, is_admin, created_at)
select ('eeeeeeee-f1f1-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'peer', 'active', 'Tools P' || n,
       '1999f1' || lpad(n::text, 5, '0'), '1980-01-01', 'T1–T6', 'CA', false, now() - interval '400 days'
  from generate_series(1, 100) n;

\set QUIET off

\echo ''
\echo '== 1. a member cannot set flags, make groups, start surveys, or read any of them =='
\echo '   expect: six ERRORs Not an administrator, then permission denied for table survey_answers'
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-f1f1-0000-0000-00000000000a","role":"authenticated"}';
savepoint s1;
select public.admin_flag_set('probe-flag', 'on');
rollback to savepoint s1;
select public.admin_cohort_save('G', 'mentor');
rollback to savepoint s1;
select public.admin_survey_start('Q?', 'scale');
rollback to savepoint s1;
select public.admin_surveys();
rollback to savepoint s1;
select public.admin_club_lifecycle();
rollback to savepoint s1;
select public.admin_digest_preview();
rollback to savepoint s1;
select count(*) from public.survey_answers;
rollback to savepoint s1;

\echo ''
\echo '== 2. rollouts: administrators first, then a share, never a suspended member =='
set local role postgres;
set local request.jwt.claims = '{"sub":"ffffffff-f1f1-0000-0000-00000000000f","role":"authenticated"}';
set local role authenticated;
select public.admin_flag_set('probe-flag', 'admins');
\echo '   expect: admin t | member f'
select public.my_flags() -> 'probe-flag' as admin_sees;
set local role postgres;
set local request.jwt.claims = '{"sub":"aaaaaaaa-f1f1-0000-0000-00000000000a","role":"authenticated"}';
set local role authenticated;
select public.my_flags() -> 'probe-flag' as member_sees;
set local role postgres;
set local request.jwt.claims = '{"sub":"ffffffff-f1f1-0000-0000-00000000000f","role":"authenticated"}';
set local role authenticated;
select public.admin_flag_set('probe-flag', 'some', 30);
set local role postgres;
\echo '   expect: about 30 of 100 (between 15 and 45) | t, the same ones at 60'
create temp table at30 as select n from generate_series(1, 100) n
 where (select public.my_flags() from (select set_config('request.jwt.claims',
         json_build_object('sub', 'eeeeeeee-f1f1-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true)) x)
       -> 'probe-flag' = 'true';
select count(*) between 15 and 45 as about_30 from at30;
set local request.jwt.claims = '{"sub":"ffffffff-f1f1-0000-0000-00000000000f","role":"authenticated"}';
set local role authenticated;
select public.admin_flag_set('probe-flag', 'some', 60);
set local role postgres;
select bool_and((select public.my_flags() from (select set_config('request.jwt.claims',
         json_build_object('sub', 'eeeeeeee-f1f1-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true)) x)
       -> 'probe-flag' = 'true') as kept_at_60
  from at30;
\echo '   expect: suspended f, at 100 too'
set local request.jwt.claims = '{"sub":"ffffffff-f1f1-0000-0000-00000000000f","role":"authenticated"}';
set local role authenticated;
select public.admin_flag_set('probe-flag', 'some', 100);
set local role postgres;
set local request.jwt.claims = '{"sub":"cccccccc-f1f1-0000-0000-00000000000c","role":"authenticated"}';
set local role authenticated;
select public.my_flags() -> 'probe-flag' as suspended_sees;

\echo ''
\echo '== 3. surveys: asked once, never a suspended member, new members only when so =='
set local role postgres;
set local request.jwt.claims = '{"sub":"ffffffff-f1f1-0000-0000-00000000000f","role":"authenticated"}';
set local role authenticated;
select public.admin_survey_start('How was it?', 'choice', array['Good', 'Fine', 'Bad'], 'all', true) is not null as anon_survey;
select public.admin_survey_start('Welcome! Easy to join?', 'scale', null, 'new', false) is not null as new_survey;
set local role postgres;
set local request.jwt.claims = '{"sub":"cccccccc-f1f1-0000-0000-00000000000c","role":"authenticated"}';
set local role authenticated;
\echo '   expect: suspended gets nothing (null)'
select public.my_survey() as suspended_asked;
set local role postgres;
set local request.jwt.claims = '{"sub":"aaaaaaaa-f1f1-0000-0000-00000000000a","role":"authenticated"}';
set local role authenticated;
\echo '   expect: M is asked How was it?; answers 1; then is asked nothing (never the new-member one)'
select public.my_survey() ->> 'question' as m_asked;
select public.survey_answer((public.my_survey() ->> 'id')::uuid, 1);
select public.my_survey() as m_asked_after;
\echo '   expect: ERROR You have answered this already'
set local role postgres;
select id as anon_id from public.surveys where question = 'How was it?' \gset
set local role authenticated;
savepoint s3;
select public.survey_answer(:'anon_id', 0);
rollback to savepoint s3;
set local role postgres;
\echo '   expect: the anonymous answer keeps no member and no time | 1 answered'
select count(*) filter (where member_id is null and answered_at is null) as kept_anonymous,
       (select count(*) from public.survey_responses r join public.surveys s on s.id = r.survey_id
         where s.question = 'How was it?' and r.outcome = 'answered') as answered
  from public.survey_answers a join public.surveys s on s.id = a.survey_id
 where s.question = 'How was it?';
set local request.jwt.claims = '{"sub":"bbbbbbbb-f1f1-0000-0000-00000000000b","role":"authenticated"}';
set local role authenticated;
\echo '   expect: N says Not now to the first, then gets the new-member one; its answer is named'
select public.survey_dismiss((public.my_survey() ->> 'id')::uuid);
select public.my_survey() ->> 'question' as n_asked;
select public.survey_answer((public.my_survey() ->> 'id')::uuid, null, 4);
set local role postgres;
select a.member_id = 'bbbbbbbb-f1f1-0000-0000-00000000000b' and a.answered_at is not null as named
  from public.survey_answers a join public.surveys s on s.id = a.survey_id
 where s.question = 'Welcome! Easy to join?';
set local request.jwt.claims = '{"sub":"ffffffff-f1f1-0000-0000-00000000000f","role":"authenticated"}';
set local role authenticated;
\echo '   expect: counts [0,1,0] answered 1 dismissed 1; scale counts [0,0,0,1,0]'
select s ->> 'question' as q, s -> 'counts' as counts, s -> 'answered' as answered, s -> 'dismissed' as dismissed
  from jsonb_array_elements(public.admin_surveys()) s
 where s ->> 'question' in ('How was it?', 'Welcome! Easy to join?')
 order by 1;

\echo ''
\echo '== 4. groups: relatives, and everybody =='
\echo '   expect: Relatives members 1; everybody includes them (>= 104)'
select public.admin_cohort_save('Relatives', 'family') is not null as saved;
select (c -> 'numbers' ->> 'members')::int as relatives,
       (public.admin_cohorts_compare() -> 'everybody' ->> 'members')::int >= 104 as everybody
  from jsonb_array_elements(public.admin_cohorts_compare() -> 'groups') c
 where c ->> 'name' = 'Relatives';
\echo '   expect: surveys for the group Relatives, mentors, quadriplegics and New York; the listing names'
\echo '           the group; F is asked the group one; M (now quad) the quad one, then nothing; N (now in NY)'
\echo '           the New York one'
set local role postgres;
select id as relatives_id from public.admin_cohorts where name = 'Relatives' \gset
set local role authenticated;
select public.admin_survey_start('Relatives only?', 'scale', null, 'group', false, :'relatives_id') is not null as group_survey;
select public.admin_survey_start('Mentors only?', 'scale', null, 'mentor', false) is not null as mentor_survey;
select public.admin_survey_start('Quads only?', 'scale', null, 'quad', false) is not null as quad_survey;
select public.admin_survey_start('New York only?', 'scale', null, 'state', false, null, 'NY') is not null as state_survey;
select s ->> 'groupName' as group_name from jsonb_array_elements(public.admin_surveys()) s
 where s ->> 'question' = 'Relatives only?';
set local role postgres;
set local request.jwt.claims = '{"sub":"dddddddd-f1f1-0000-0000-00000000000d","role":"authenticated"}';
set local role authenticated;
select public.survey_dismiss((public.my_survey() ->> 'id')::uuid);
select public.my_survey() ->> 'question' as f_asked;
set local role postgres;
update public.members set injury_type = 'quad' where id = 'aaaaaaaa-f1f1-0000-0000-00000000000a';
update public.members set state = 'NY' where id = 'bbbbbbbb-f1f1-0000-0000-00000000000b';
set local request.jwt.claims = '{"sub":"aaaaaaaa-f1f1-0000-0000-00000000000a","role":"authenticated"}';
set local role authenticated;
select public.my_survey() ->> 'question' as m_asked;
select public.survey_dismiss((public.my_survey() ->> 'id')::uuid);
select public.my_survey() ->> 'question' as m_asked_then;
set local role postgres;
set local request.jwt.claims = '{"sub":"bbbbbbbb-f1f1-0000-0000-00000000000b","role":"authenticated"}';
set local role authenticated;
select public.my_survey() ->> 'question' as n_asked;
set local role postgres;
set local request.jwt.claims = '{"sub":"ffffffff-f1f1-0000-0000-00000000000f","role":"authenticated"}';
set local role authenticated;

\echo ''
\echo '== 5. lifecycle: M active last week and this, F only last week, S back after a break =='
set local role postgres;
insert into public.sign_ins (session_id, user_id, method, at) values
  (gen_random_uuid(), 'aaaaaaaa-f1f1-0000-0000-00000000000a', 'email', date_trunc('week', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles' - interval '3 days'),
  (gen_random_uuid(), 'aaaaaaaa-f1f1-0000-0000-00000000000a', 'email', now() - interval '1 minute'),
  (gen_random_uuid(), 'dddddddd-f1f1-0000-0000-00000000000d', 'email', date_trunc('week', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles' - interval '3 days'),
  (gen_random_uuid(), 'cccccccc-f1f1-0000-0000-00000000000c', 'email', date_trunc('week', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles' - interval '10 days'),
  (gen_random_uuid(), 'cccccccc-f1f1-0000-0000-00000000000c', 'email', now() - interval '1 minute');
set local role authenticated;
\echo '   expect: 8 | t | t | t'
select jsonb_array_length(l) as weeks,
       (l -> -1 ->> 'returning')::int >= 1 as m_returning,
       (l -> -1 ->> 'quiet')::int >= 1 as f_quiet,
       (l -> -1 ->> 'back')::int >= 1 as s_back
  from (select public.admin_club_lifecycle() as l) x;

\echo ''
\echo '== 6. the Monday email: only with the secret, only to administrators who want it, alerts not twice =='
\echo '   expect: ERROR permission denied for function admin_digest_due (a member, even an administrator)'
savepoint s6;
select public.admin_digest_due('anything');
rollback to savepoint s6;
set local role postgres;
\echo '   expect: ERROR Not the digest.'
savepoint s6b;
select public.admin_digest_due('wrong');
rollback to savepoint s6b;
-- Every alert, as if all had fired, and Z turns the email off.
create temp table secret as
  select decrypted_secret as s from vault.decrypted_secrets where name = 'admin_digest_secret';
\echo '   expect: Z is in the recipients | then, turned off, is not'
select (public.admin_digest_due((select s from secret)) -> 'recipients') ? 'z@tools.test' as z_gets_it;
insert into public.admin_digest_optouts (member_id) values ('ffffffff-f1f1-0000-0000-00000000000f');
select (public.admin_digest_due((select s from secret)) -> 'recipients') ? 'z@tools.test' as z_after_off;
\echo '   expect: an alert logged today is not sent again (0)'
insert into public.admin_digest_log (kind, sent_on)
values ('no_signups', (now() at time zone 'America/Los_Angeles')::date),
       ('crashes', (now() at time zone 'America/Los_Angeles')::date),
       ('activity_drop', (now() at time zone 'America/Los_Angeles')::date)
on conflict do nothing;
select jsonb_array_length(public.admin_digest_due((select s from secret)) -> 'alerts') as alerts_again;

rollback;
