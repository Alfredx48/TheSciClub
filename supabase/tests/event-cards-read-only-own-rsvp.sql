-- ============================================================================
-- An event card's read carries the reader's own answer, nobody else's
-- ============================================================================
-- Home's and Chat's event cards read visible_events with event_rsvps(member_id,status)
-- embedded and no filter of their own (PostgREST refuses a filter on what an
-- RPC embeds): "members read own rsvps" is all that keeps the answers to the
-- reader's. The embed is the subquery below.
--
--   psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/event-cards-read-only-own-rsvp.sql
--
-- Rolls back. Do not point it at the live project. Checked on the local
-- stack, 2026-12-15: as expected below.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

insert into public.members (id, type, status, display_name, username, phone, birth_date, level_range, state, is_admin) values
  ('aaaaaaaa-1215-0000-0000-00000000000a', 'peer', 'active', 'Ada', 'ada1215', null, '1980-01-01', 'C5–C8', 'CA', false),
  ('aaaaaaaa-1215-0000-0000-00000000000b', 'peer', 'active', 'Bo',  'bo1215',  null, '1981-01-01', 'C5–C8', 'CA', false),
  ('aaaaaaaa-1215-0000-0000-00000000000c', 'peer', 'active', 'Cy',  'cy1215',  null, '1982-01-01', 'C5–C8', 'CA', false);
insert into public.events (id, title, start_time, audience, added_by, host_name) values
  ('cccccccc-1215-0000-0000-000000000001', 'Probe picnic 1215', now() + interval '8 days', 'club',
   'aaaaaaaa-1215-0000-0000-00000000000a', 'Probe host');
insert into public.event_rsvps (event_id, member_id, status) values
  ('cccccccc-1215-0000-0000-000000000001', 'aaaaaaaa-1215-0000-0000-00000000000a', 'going'),
  ('cccccccc-1215-0000-0000-000000000001', 'aaaaaaaa-1215-0000-0000-00000000000b', 'interested');

select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-1215-0000-0000-00000000000b","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
\echo ''
\echo '== 1. Bo reads the card: his own answer only (expect ["interested"]) =='
select (select json_agg(r.status) from public.event_rsvps r where r.event_id = e.id) as answers
  from public.visible_events() e where e.id = 'cccccccc-1215-0000-0000-000000000001';
reset role;

select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-1215-0000-0000-00000000000c","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
\echo ''
\echo '== 2. Cy, who did not answer, sees the event and no answers (expect one row, empty) =='
select (select json_agg(r.status) from public.event_rsvps r where r.event_id = e.id) as answers
  from public.visible_events() e where e.id = 'cccccccc-1215-0000-0000-000000000001';
reset role;

rollback;
