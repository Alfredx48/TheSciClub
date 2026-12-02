-- ============================================================================
-- When the club emails a member about their notifications
-- ============================================================================
-- 20261202160000: right away only with notifications off, ten minutes on,
-- 8 am to 9 pm their time, at most two a day but for an event's change or an
-- Important message; the morning roundup with notifications on or off; each
-- notification emailed once; nothing they have read; and the time zones.
--
-- Clocks are tomorrow's and the day after's in California, so the probe does
-- not depend on when it runs.
--
--   psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/when-the-club-emails-a-member.sql
--
-- Rolls back.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

create temp table clock as
  select ((now() at time zone 'America/Los_Angeles')::date + 1 + interval '14 hours') at time zone 'America/Los_Angeles' as at14,
         ((now() at time zone 'America/Los_Angeles')::date + 1 + interval '22 hours') at time zone 'America/Los_Angeles' as at22,
         ((now() at time zone 'America/Los_Angeles')::date + 2 + interval '9 hours')  at time zone 'America/Los_Angeles' as morning,
         ((now() at time zone 'America/Los_Angeles')::date + 2 + interval '15 hours') at time zone 'America/Los_Angeles' as afternoon;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('12021601-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ana@probe.example', now()),
  ('12021601-0000-4000-8000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bo@probe.example', now()),
  ('12021601-0000-4000-8000-00000000000c', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cy@probe.example', now()),
  ('12021601-0000-4000-8000-00000000000d', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'di@probe.example', now());
insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, city, is_admin) values
  ('12021601-0000-4000-8000-00000000000a', 'peer', 'active', 'Ana Probe', '19990121601', '1980-01-01', 'T1–T6', 'CA', 'Sacramento', false),
  ('12021601-0000-4000-8000-00000000000b', 'peer', 'active', 'Bo Probe',  '19990121602', '1980-01-01', 'T1–T6', 'CA', 'Sacramento', false),
  ('12021601-0000-4000-8000-00000000000c', 'peer', 'active', 'Cy Probe',  '19990121603', '1980-01-01', 'T1–T6', 'CA', 'Sacramento', false),
  ('12021601-0000-4000-8000-00000000000d', 'peer', 'active', 'Di Probe',  '19990121604', '1980-01-01', 'T1–T6', 'CA', 'Sacramento', false);

-- Cy has a phone that can be notified; Di switched off the right-away emails.
insert into public.push_subscriptions (endpoint, member_id, p256dh, auth)
  values ('https://fcm.googleapis.com/fcm/send/probe-cy', '12021601-0000-4000-8000-00000000000c',
          'BProbeProbeProbeProbeProbeProbeProbeProbeProbeProbeProbeProbeProbeProbeProbeProbeProbeProb', 'ProbeProbeProbeProbe12');
update public.members set email_messages = false where id = '12021601-0000-4000-8000-00000000000d';

insert into public.chat_threads (id, kind, name, direct_key, created_by) values
  ('12021601-0000-4000-8000-0000000000d1', 'direct', null,
   '12021601-0000-4000-8000-00000000000a:12021601-0000-4000-8000-00000000000b', '12021601-0000-4000-8000-00000000000b'),
  ('12021601-0000-4000-8000-0000000000d2', 'direct', null,
   '12021601-0000-4000-8000-00000000000b:12021601-0000-4000-8000-00000000000c', '12021601-0000-4000-8000-00000000000b'),
  ('12021601-0000-4000-8000-0000000000e1', 'group', 'Probe crew', null, '12021601-0000-4000-8000-00000000000b');
insert into public.chat_thread_members (thread_id, member_id, joined_at)
  select t, m, now() - interval '1 day'
    from (values
      ('12021601-0000-4000-8000-0000000000d1'::uuid, '12021601-0000-4000-8000-00000000000a'::uuid),
      ('12021601-0000-4000-8000-0000000000d1', '12021601-0000-4000-8000-00000000000b'),
      ('12021601-0000-4000-8000-0000000000d2', '12021601-0000-4000-8000-00000000000b'),
      ('12021601-0000-4000-8000-0000000000d2', '12021601-0000-4000-8000-00000000000c'),
      ('12021601-0000-4000-8000-0000000000e1', '12021601-0000-4000-8000-00000000000a'),
      ('12021601-0000-4000-8000-0000000000e1', '12021601-0000-4000-8000-00000000000b'),
      ('12021601-0000-4000-8000-0000000000e1', '12021601-0000-4000-8000-00000000000c'),
      ('12021601-0000-4000-8000-0000000000e1', '12021601-0000-4000-8000-00000000000d')) v(t, m);

create temp table secret as
  select s.decrypted_secret as s from vault.decrypted_secrets s where s.name = 'push_notify_secret';

-- Who is due at a time: name, which, how many bell rows.
create temp view probe_due as
  select m.display_name as who, d.which, cardinality(d.ids) as rows, c.at
    from (select at14 as at from clock) c
    cross join lateral private.notification_emails_due(c.at) d
    join public.members m on m.id = d.member_id
   where m.display_name like '%Probe';

\echo ''
\echo '== 0. time zones (expect Denver, Chicago, Chicago, Chicago, Indianapolis, Phoenix, Los_Angeles, Los_Angeles) =='
select private.state_timezone('TX', 31.76, -106.49) as el_paso,
       private.state_timezone('TX', 29.76, -95.37) as houston,
       private.state_timezone('FL', 30.42, -87.22) as pensacola,
       private.state_timezone('IN', 41.59, -87.35) as gary,
       private.state_timezone('IN', 39.77, -86.16) as indianapolis,
       private.state_timezone('AZ', null, null) as phoenix,
       private.state_timezone(null, null, null) as no_state,
       private.member_timezone('12021601-0000-4000-8000-00000000000a') as ana;

\echo ''
\echo '== 1. Bo writes to Ana and to Cy at 1:45 pm: at 2 pm Ana is due right away; Cy has notifications (expect Ana instant 1) =='
insert into public.chat_messages (thread_id, author_id, body, created_at) select t, '12021601-0000-4000-8000-00000000000b', 'Hello', clock.at14 - interval '15 minutes'
  from clock, unnest(array['12021601-0000-4000-8000-0000000000d1', '12021601-0000-4000-8000-0000000000d2']::uuid[]) t;
select who, which, rows from probe_due;

\echo ''
\echo '== 2. at 10 pm, quiet hours: nothing right away (expect 0 rows) =='
select m.display_name, d.which from clock, private.notification_emails_due(clock.at22) d
  join public.members m on m.id = d.member_id where m.display_name like '%Probe';

\echo ''
\echo '== 3. Bo writes in the crew: Ana is due both; Di switched these off (expect Ana instant 2) =='
insert into public.chat_messages (thread_id, author_id, body, created_at)
  select '12021601-0000-4000-8000-0000000000e1', '12021601-0000-4000-8000-00000000000b', 'Hi all', clock.at14 - interval '15 minutes' from clock;
select who, which, rows from probe_due;

\echo ''
\echo '== 4. two emails today already: messages wait; an event''s change does not (expect 0 rows; then Ana instant 3) =='
insert into private.notification_emails_sent (member_id, which, sent_at)
  select '12021601-0000-4000-8000-00000000000a'::uuid, 'instant', clock.at14 - interval '2 hours' from clock
  union all
  select '12021601-0000-4000-8000-00000000000a', 'instant', clock.at14 - interval '1 hour' from clock;
select who, which, rows from probe_due;
insert into public.notifications (member_id, kind, tag, detail)
  values ('12021601-0000-4000-8000-00000000000a', 'event_changed', 'event_changed:probe', 'time');
select who, which, rows from probe_due;

\echo ''
\echo '== 5. the next morning at 9, as push-notify asks: Ana everything, Cy the message 19 hours unread, Di the crew (expect 3 roundups) =='
select e.email, e.which, (select string_agg(i ->> 'kind', ',' order by i ->> 'kind') from jsonb_array_elements(e.items) i) as kinds
  from clock, secret, public.notification_emails(secret.s, jsonb_build_object('at', clock.morning)) e
 where e.email like '%@probe.example' order by e.email;

\echo ''
\echo '== 6. asked again: each notification is emailed once (expect 0 rows) =='
select e.email from clock, secret, public.notification_emails(secret.s, jsonb_build_object('at', clock.morning)) e
 where e.email like '%@probe.example';

\echo ''
\echo '== 7. Bo writes again: only that conversation, right away, in the afternoon (expect ana, instant, direct) =='
insert into public.chat_messages (thread_id, author_id, body, created_at)
  select '12021601-0000-4000-8000-0000000000d1', '12021601-0000-4000-8000-00000000000b', 'Still on?', clock.afternoon - interval '15 minutes' from clock;
select e.email, e.which, (select string_agg(i ->> 'kind', ',') from jsonb_array_elements(e.items) i) as kinds
  from clock, secret, public.notification_emails(secret.s, jsonb_build_object('at', clock.afternoon)) e
 where e.email like '%@probe.example';

\echo ''
\echo '== 8. what Ana has read is not emailed (expect 0 rows) =='
insert into public.chat_messages (thread_id, author_id, body, created_at)
  select '12021601-0000-4000-8000-0000000000e1', '12021601-0000-4000-8000-00000000000b', 'Plans?', clock.afternoon - interval '15 minutes' from clock;
update public.notifications set read_at = clock_timestamp()
 where member_id = '12021601-0000-4000-8000-00000000000a' and read_at is null;
update public.chat_thread_members set last_read_at = clock_timestamp()
 where member_id = '12021601-0000-4000-8000-00000000000a';
select m.display_name, d.which from clock, private.notification_emails_due(clock.afternoon + interval '1 hour') d
  join public.members m on m.id = d.member_id where m.display_name = 'Ana Probe';

\echo ''
\echo '== 9. nobody but the trigger may ask (expect permission denied) =='
set local role authenticated;
select count(*) from public.notification_emails('guess', '{}');

rollback;
