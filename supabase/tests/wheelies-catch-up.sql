-- ============================================================================
-- Wheelie points counted when History opens (20261203210000)
-- ============================================================================
-- Ana asks her first question. Nothing has counted it yet: the stored totals
-- have no row for her. She opens History (public.wheelies_catch_up) ten
-- minutes after the last count: it counts, and her total is stored. She asks
-- another and opens History again at once: counted within five minutes, so
-- not again, and the stored total stays. Six minutes on, it counts again.
-- Somebody who is not a member is refused. The nightly count is scheduled
-- once a day.
--
-- Expected:
--   "before: none | first: counted, stored 60 | again at once: not counted,
--    stored 60 | after five minutes: counted, stored 70 | not a member:
--    refused | nightly: 5 8 * * *"
-- Run against the test project on 2026-12-03: as expected.
--
--   node --env-file=.env.local <runner> supabase/tests/wheelies-catch-up.sql
--
-- Ends in an exception, so nothing is kept. Do not point it at the hosted project.
-- ============================================================================

do $$
declare
  ana constant uuid := 'a1ee0000-1203-0000-0000-000000000001';
  nobody constant uuid := 'a1ee0000-1203-0000-0000-00000000000f';
  first_q constant uuid := 'a1ee0000-1203-0000-0000-0000000000a1';
  second_q constant uuid := 'a1ee0000-1203-0000-0000-0000000000a2';
  before_any text;
  first_ran boolean;
  first_stored text;
  again_ran boolean;
  again_stored text;
  later_ran boolean;
  later_stored text;
  stranger text;
  nightly text;
begin
  insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state) values
    (ana, 'peer', 'active', 'Ana', '19991203001', '1980-01-01', 'T1–T6', null);
  insert into public.chat_topics (id, room_id, author_id, title, is_question) values
    (first_q, 'bowel', ana, 'Probe first question', true);
  insert into public.chat_posts (topic_id, author_id, body) values (first_q, ana, 'Probe');

  select coalesce((select w.points::text from public.member_wheelies w where w.member_id = ana), 'none')
    into before_any;

  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  update private.wheelies_counted set at = now() - interval '10 minutes';
  first_ran := public.wheelies_catch_up();
  select coalesce((select w.points::text from public.member_wheelies w where w.member_id = ana), 'none')
    into first_stored;

  insert into public.chat_topics (id, room_id, author_id, title, is_question) values
    (second_q, 'bowel', ana, 'Probe second question', true);
  insert into public.chat_posts (topic_id, author_id, body) values (second_q, ana, 'Probe');
  again_ran := public.wheelies_catch_up();
  select coalesce((select w.points::text from public.member_wheelies w where w.member_id = ana), 'none')
    into again_stored;

  update private.wheelies_counted set at = now() - interval '6 minutes';
  later_ran := public.wheelies_catch_up();
  select coalesce((select w.points::text from public.member_wheelies w where w.member_id = ana), 'none')
    into later_stored;

  perform set_config('request.jwt.claims', json_build_object('sub', nobody, 'role', 'authenticated')::text, true);
  update private.wheelies_counted set at = now() - interval '10 minutes';
  begin
    perform public.wheelies_catch_up();
    stranger := 'counted';
  exception when insufficient_privilege then
    stranger := 'refused';
  end;

  select j.schedule into nightly from cron.job j where j.jobname = 'refresh-wheelies';

  raise exception 'RESULT before: % | first: %, stored % | again at once: %, stored % | after five minutes: %, stored % | not a member: % | nightly: %',
    before_any,
    case when first_ran then 'counted' else 'not counted' end, first_stored,
    case when again_ran then 'counted' else 'not counted' end, again_stored,
    case when later_ran then 'counted' else 'not counted' end, later_stored,
    stranger, nightly;
end;
$$;
