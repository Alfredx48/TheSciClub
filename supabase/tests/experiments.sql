-- ============================================================================
-- Experiments (20261201100000): who can do what, each member's version, and
-- the goal counted only for members who have had its whole window
-- ============================================================================
--   docker run --rm -i --network host -e PGPASSWORD=postgres postgres:17-alpine \
--     psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f - < supabase/tests/experiments.sql
--
-- Rolls back. Do not point it at the hosted project.
-- ============================================================================

\set ON_ERROR_STOP off
\set QUIET on
\pset pager off

begin;

-- Z the administrator, M a member of 40 days, R removed, and 200 accounts
-- still joining (no member yet), all made a year ago.
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at)
select id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', email, now(), now() - interval '365 days'
  from (values
    ('ffffffff-e0e0-0000-0000-00000000000f'::uuid, 'z@exp.test'),
    ('aaaaaaaa-e0e0-0000-0000-00000000000a'::uuid, 'm@exp.test'),
    ('bbbbbbbb-e0e0-0000-0000-00000000000b'::uuid, 'r@exp.test')
  ) v(id, email);
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at)
select ('cccccccc-e0e0-0000-0000-' || lpad(n::text, 12, '0'))::uuid,
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'j' || n || '@exp.test', now(), now() - interval '365 days'
  from generate_series(1, 200) n;

insert into public.members
  (id, type, status, display_name, phone, birth_date, level_range, state, is_admin, created_at)
values
  ('ffffffff-e0e0-0000-0000-00000000000f', 'peer', 'active',  'Exp Z', '19990e00001', '1980-01-01', 'T1–T6', 'CA', true,  now() - interval '365 days'),
  ('aaaaaaaa-e0e0-0000-0000-00000000000a', 'peer', 'active',  'Exp M', '19990e00002', '1980-01-01', 'T1–T6', 'CA', false, now() - interval '40 days'),
  ('bbbbbbbb-e0e0-0000-0000-00000000000b', 'peer', 'removed', 'Exp R', '19990e00003', '1980-01-01', 'T1–T6', 'CA', false, now() - interval '40 days');

\set QUIET off

\echo ''
\echo '== 1. a member cannot start, list, plan or read experiments =='
\echo '   expect: four ERRORs (Not an administrator x3, permission denied for table experiments)'
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-e0e0-0000-0000-00000000000a","role":"authenticated"}';
savepoint s1;
select public.admin_experiment_start('probe-switch', 'Probe', 'came_back_week');
rollback to savepoint s1;
select public.admin_experiments();
rollback to savepoint s1;
select public.admin_experiment_plan('posted_week', 'all');
rollback to savepoint s1;
select count(*) from public.experiments;
rollback to savepoint s1;
\echo '   expect: ERRORs permission denied for table experiment_exposures, function experiment_activity'
select count(*) from public.experiment_exposures;
rollback to savepoint s1;
select count(*) from public.experiment_activity();
rollback to savepoint s1;

\echo ''
\echo '== 2. with nothing running, everybody gets A =='
\echo '   expect: a'
select public.my_variant('probe-switch');

\echo ''
\echo '== 3. the administrator starts one; a second on the same switch is refused =='
\echo '   expect: a uuid; then ERROR That switch already has an experiment running'
set local role postgres;
set local request.jwt.claims = '{"sub":"ffffffff-e0e0-0000-0000-00000000000f","role":"authenticated"}';
set local role authenticated;
select public.admin_experiment_start('probe-switch', 'Probe', 'came_back_week') is not null as started;
savepoint s3;
select public.admin_experiment_start('probe-switch', 'Again', 'posted_week');
rollback to savepoint s3;

\echo ''
\echo '== 4. a member always gets the same version, counted once =='
\echo '   expect: t | 1'
set local role postgres;
set local request.jwt.claims = '{"sub":"aaaaaaaa-e0e0-0000-0000-00000000000a","role":"authenticated"}';
set local role authenticated;
select public.my_variant('probe-switch') = public.my_variant('probe-switch') as same;
set local role postgres;
select count(*) as m_counted from public.experiment_exposures
 where user_id = 'aaaaaaaa-e0e0-0000-0000-00000000000a';

\echo ''
\echo '== 5. a removed member gets A and is not counted =='
\echo '   expect: a | 0'
set local request.jwt.claims = '{"sub":"bbbbbbbb-e0e0-0000-0000-00000000000b","role":"authenticated"}';
set local role authenticated;
select public.my_variant('probe-switch') as r_version;
set local role postgres;
select count(*) as r_counted from public.experiment_exposures
 where user_id = 'bbbbbbbb-e0e0-0000-0000-00000000000b';

\echo ''
\echo '== 6. 200 accounts still joining split about half and half =='
\echo '   expect: 200 | t'
do $$
declare n int;
begin
  for n in 1..200 loop
    perform set_config('request.jwt.claims',
      json_build_object('sub', 'cccccccc-e0e0-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
    perform public.my_variant('probe-switch');
  end loop;
end $$;
select count(*) as joining_counted,
       count(*) filter (where variant = 'b') between 70 and 130 as about_half
  from public.experiment_exposures x
 where x.user_id::text like 'cccccccc-e0e0-%';

\echo ''
\echo '== 7. new members only: an older account gets A and is not counted =='
\echo '   expect: a | 0'
set local request.jwt.claims = '{"sub":"ffffffff-e0e0-0000-0000-00000000000f","role":"authenticated"}';
set local role authenticated;
select public.admin_experiment_start('probe-new', 'New only', 'posted_week', 'new') is not null as started;
set local role postgres;
set local request.jwt.claims = '{"sub":"aaaaaaaa-e0e0-0000-0000-00000000000a","role":"authenticated"}';
set local role authenticated;
select public.my_variant('probe-new') as m_version;
set local role postgres;
select count(*) as m_counted from public.experiment_exposures x
  join public.experiments e on e.id = x.experiment_id
 where e.switch = 'probe-new';

\echo ''
\echo '== 8. the goal counts only those who have had the week =='
-- M first saw it 10 days ago and signed in 3 days later: reached. Account 1
-- saw it 10 days ago and did nothing: had the week, not reached. Everyone
-- else saw it just now: not yet counted.
update public.experiment_exposures x set first_seen_at = now() - interval '10 days'
  from public.experiments e
 where e.id = x.experiment_id and e.switch = 'probe-switch'
   and x.user_id in ('aaaaaaaa-e0e0-0000-0000-00000000000a', 'cccccccc-e0e0-0000-0000-000000000001');
insert into public.sign_ins (session_id, user_id, method, at)
values (gen_random_uuid(), 'aaaaaaaa-e0e0-0000-0000-00000000000a', 'email', now() - interval '7 days');
\echo '   expect: 201 | 2 | 1'
set local request.jwt.claims = '{"sub":"ffffffff-e0e0-0000-0000-00000000000f","role":"authenticated"}';
set local role authenticated;
select sum((v ->> 'exposed')::int) as exposed,
       sum((v ->> 'finished')::int) as finished,
       sum((v ->> 'reached')::int) as reached
  from jsonb_array_elements(public.admin_experiments()) e,
       jsonb_array_elements(e -> 'variants') v
 where e ->> 'switch' = 'probe-switch';

\echo ''
\echo '== 9. ended keeping B: everybody gets B, and nobody more is counted =='
\echo '   expect: b | 201'
select public.admin_experiment_end((
  select (e ->> 'id')::uuid from jsonb_array_elements(public.admin_experiments()) e
   where e ->> 'switch' = 'probe-switch'), 'b');
set local role postgres;
set local request.jwt.claims = '{"sub":"bbbbbbbb-e0e0-0000-0000-00000000000b","role":"authenticated"}';
set local role authenticated;
select public.my_variant('probe-switch') as after_end;
set local role postgres;
select count(*) as still_counted from public.experiment_exposures x
  join public.experiments e on e.id = x.experiment_id
 where e.switch = 'probe-switch';

\echo ''
\echo '== 10. planning, and an unknown goal =='
\echo '   expect: t; then ERROR Unknown goal: nope'
set local request.jwt.claims = '{"sub":"ffffffff-e0e0-0000-0000-00000000000f","role":"authenticated"}';
set local role authenticated;
select bool_and(public.admin_experiment_plan(g, a) ? 'weekly') as planned
  from unnest(array['reached_home', 'active_next_day', 'came_back_week', 'posted_week',
                    'rsvp_month', 'checked_in_month']) g,
       unnest(array['all', 'new']) a;
savepoint s10;
select public.admin_experiment_plan('nope', 'all');
rollback to savepoint s10;

rollback;
