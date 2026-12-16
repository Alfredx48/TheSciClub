-- ============================================================================
-- Notifications by text, for members the club cannot email
-- ============================================================================
-- 20261215100000, 20261215110000, 20261216100000 and 20261216110000: a member with no email the club can use who said yes to
-- texts is due a text on the emails' rules; nobody who stopped texts, never
-- said yes, or has an email the club can use; a STOP from Twilio stops them;
-- the texts' short links, /t/ only where the member's apps know it; and a
-- text tells only the last three days.
--
-- The clock is tomorrow at 2 pm in California, so the probe does not depend
-- on when it runs.
--
--   psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/notification-texts.sql
--
-- Rolls back.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

create temp table clock as
  select ((now() at time zone 'America/Los_Angeles')::date + 1 + interval '14 hours') at time zone 'America/Los_Angeles' as at14;

-- Ann and Bea and Cal joined by phone; Dee has an email. Ann said yes to
-- texts, Bea said yes and stopped, Cal never said, Dee said yes too.
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, phone) values
  ('12121510-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, null, '15555550101'),
  ('12121510-0000-4000-8000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, null, '15555550102'),
  ('12121510-0000-4000-8000-00000000000c', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, null, '15555550103'),
  ('12121510-0000-4000-8000-00000000000d', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dee@probe.example', now(), null),
  ('12121510-0000-4000-8000-00000000000e', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'eve@probe.example', now(), null);
insert into public.members (id, type, status, display_name, birth_date, level_range, state, city, is_admin) values
  ('12121510-0000-4000-8000-00000000000a', 'peer', 'active', 'Ann Probe', '1980-01-01', 'T1–T6', 'CA', 'Sacramento', false),
  ('12121510-0000-4000-8000-00000000000b', 'peer', 'active', 'Bea Probe', '1980-01-01', 'T1–T6', 'CA', 'Sacramento', false),
  ('12121510-0000-4000-8000-00000000000c', 'peer', 'active', 'Cal Probe', '1980-01-01', 'T1–T6', 'CA', 'Sacramento', false),
  ('12121510-0000-4000-8000-00000000000d', 'peer', 'active', 'Dee Probe', '1980-01-01', 'T1–T6', 'CA', 'Sacramento', false),
  ('12121510-0000-4000-8000-00000000000e', 'peer', 'active', 'Eve Probe', '1980-01-01', 'T1–T6', 'CA', 'Sacramento', false);
insert into public.sms_consents (member_id, phone, consent_text, opted_out_at, opted_out_by) values
  ('12121510-0000-4000-8000-00000000000a', '+15555550101', repeat('Yes, text me. ', 5), null, null),
  ('12121510-0000-4000-8000-00000000000b', '+15555550102', repeat('Yes, text me. ', 5), now(), 'member'),
  ('12121510-0000-4000-8000-00000000000d', '+15555550104', repeat('Yes, text me. ', 5), null, null);

-- Eve mentions each of them an hour before the clock; none has a phone the
-- club can notify, so each is due right away.
insert into public.notifications (member_id, kind, tag, actor_id, created_at)
  select m, 'mention', 'probe:' || m, '12121510-0000-4000-8000-00000000000e', (select at14 from clock) - interval '1 hour'
    from unnest(array['12121510-0000-4000-8000-00000000000a', '12121510-0000-4000-8000-00000000000b',
                      '12121510-0000-4000-8000-00000000000c', '12121510-0000-4000-8000-00000000000d']::uuid[]) m;

-- Ann also has a mention left unread from four days ago: too old to text
-- (20261216100000), and an email would still tell it.
insert into public.notifications (member_id, kind, tag, actor_id, created_at)
  select '12121510-0000-4000-8000-00000000000a', 'mention', 'probe:old', '12121510-0000-4000-8000-00000000000e',
         at14 - interval '4 days' from clock;

-- Texts: Ann only, the recent mention alone (expect: Ann Probe | instant | 1).
select m.display_name, d.which, cardinality(d.ids) as told from clock, private.notification_texts_due(clock.at14) d
  join public.members m on m.id = d.member_id where m.display_name like '% Probe' order by 1;

-- Emails: Dee only; Ann, Bea and Cal have no email (expect: Dee Probe | instant).
select m.display_name, d.which from clock, private.notification_emails_due(clock.at14) d
  join public.members m on m.id = d.member_id where m.display_name like '% Probe' order by 1;

-- Short links (20261215110000): a code goes where it was made for, typed in
-- any case (expect the path twice); a code that is not one goes nowhere
-- (expect null); a code can never go to another site (expect 23514).
create temp table code as
  select private.new_text_link('12121510-0000-4000-8000-00000000000a', '/chat/rooms/probe/topics/t1') as c;
select public.text_link((select c from code)) as goes, public.text_link(upper((select c from code))) as goes_upper;
select public.text_link('zzzzz') as nowhere;
savepoint away;
select private.new_text_link('12121510-0000-4000-8000-00000000000a', '//elsewhere.example/x');
rollback to savepoint away;

-- /t/ links (20261216110000) only where every way Ann comes knows them: never
-- seen (expect f); the website (t); also an iPhone app built before /t/ (f);
-- that iPhone app updated (t).
select private.knows_short_text_links('12121510-0000-4000-8000-00000000000a') as never_seen;
insert into public.member_device_checks (member_id, seen_at, surface, os, app_built) values
  ('12121510-0000-4000-8000-00000000000a', now() - interval '3 days', 'browser', 'iOS', '2026-12-16T09:00');
select private.knows_short_text_links('12121510-0000-4000-8000-00000000000a') as website;
insert into public.member_device_checks (member_id, seen_at, surface, os, app_built) values
  ('12121510-0000-4000-8000-00000000000a', now() - interval '2 days', 'app', 'iOS', '2026-12-01T09:00');
select private.knows_short_text_links('12121510-0000-4000-8000-00000000000a') as old_app;
insert into public.member_device_checks (member_id, seen_at, surface, os, app_built) values
  ('12121510-0000-4000-8000-00000000000a', now() - interval '1 day', 'app', 'iOS', '2026-12-20T09:00');
select private.knows_short_text_links('12121510-0000-4000-8000-00000000000a') as updated_app;

-- STOP: a wrong secret is refused (expect: 42501) ...
savepoint stop;
select public.sms_stopped('not the secret', '+15555550101');
rollback to savepoint stop;

-- ... and Twilio's STOP stops Ann's texts (expect: stop_reply, and no texts due).
select public.sms_stopped(
  (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_notify_secret'),
  '+15555550101');
select c.opted_out_by from public.sms_consents c where c.member_id = '12121510-0000-4000-8000-00000000000a';
select count(*) as texts_due from clock, private.notification_texts_due(clock.at14) d
  join public.members m on m.id = d.member_id where m.display_name like '% Probe';

rollback;
