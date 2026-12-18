-- ============================================================================
-- The equipment wiki (20261201200000)
-- ============================================================================
-- Every member reads it; only administrators and org admins change it, and
-- only through equipment_save, which keeps what each product was. A hidden
-- product is read by editors only. Restore puts an earlier version back and
-- is itself kept.
--
--   psql "<database url>" -f supabase/tests/the-equipment-wiki.sql
--
-- Rolls back.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, is_admin) values
  ('aaaaaaaa-1201-0000-0000-00000000000a', 'peer', 'active', 'Ana (a member)',   '19991201100', '1980-01-01', 'C5–C8', 'CA', false),
  ('bbbbbbbb-1201-0000-0000-00000000000b', 'peer', 'active', 'Bo (org admin)',   '19991201101', '1981-01-01', 'C5–C8', 'CA', false),
  ('cccccccc-1201-0000-0000-00000000000c', 'peer', 'active', 'Cy (admin)',       '19991201102', '1982-01-01', 'C5–C8', 'CA', true),
  ('dddddddd-1201-0000-0000-00000000000d', 'peer', 'suspended', 'Di (suspended)','19991201103', '1983-01-01', 'C5–C8', 'CA', false),
  ('eeeeeeee-1201-0000-0000-00000000000e', 'mentor', 'active', 'Ed (mentor)',    '19991201104', '1984-01-01', 'C5–C8', 'CA', false);

insert into public.organizations (id, short_code, name, city) values
  ('99999999-1201-0000-0000-000000000001', 'EQP', 'Equipment Probe', 'San Jose');
insert into public.organization_representatives (organization_id, member_id) values
  ('99999999-1201-0000-0000-000000000001', 'bbbbbbbb-1201-0000-0000-00000000000b');

set local role authenticated;

\echo ''
\echo '== 1. a member reads the handcycles (expect 185 | 13: the handcycles in their styles, 20261217170000, and the off-road wheelchairs but for 3 hidden, 20261218100000) =='
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-1201-0000-0000-00000000000a","role":"authenticated"}', true) is not null as ok;
select (select count(*) from public.equipment) as products,
       (select count(*) from public.equipment_categories) as categories;

\echo ''
\echo '== 2. a member cannot change one (expect ERROR: Only administrators and org admins can change the equipment wiki.) =='
savepoint s2;
select public.equipment_save('EQ-133', '{"model":"Probe"}');
rollback to savepoint s2;

\echo ''
\echo '== 3. nor write the table, nor read the history (expect ERROR: permission denied, then 0) =='
savepoint s3;
update public.equipment set model = 'Probe' where id = 'EQ-133';
rollback to savepoint s3;
select count(*) as history_rows from public.equipment_edits;

\echo ''
\echo '== 4. a suspended member reads nothing (expect 0) =='
select set_config('request.jwt.claims',
  '{"sub":"dddddddd-1201-0000-0000-00000000000d","role":"authenticated"}', true) is not null as ok;
select count(*) as products from public.equipment;

\echo ''
\echo '== 5. an org admin changes a product it is not the maker of (expect EQ-133) =='
select set_config('request.jwt.claims',
  '{"sub":"bbbbbbbb-1201-0000-0000-00000000000b","role":"authenticated"}', true) is not null as ok;
select public.equipment_save('EQ-133', '{"model":"Probe model","price_usd":123.5}') as saved;

\echo ''
-- Counted by who made them: the product already has versions of its own (its
-- import, a picture added later), however many a database holds.
\echo '== 6. the history kept what it was (expect 1 | {model,price_usd} | Batec Hibrid 2 (Hybrid 2 Plus)) =='
select count(*) as versions,
       (array_agg(changed order by edited_at desc))[1] as last_changed,
       (array_agg(before ->> 'model' order by edited_at desc))[1] as model_before
  from public.equipment_edits
 where equipment_id = 'EQ-133' and edited_by = 'bbbbbbbb-1201-0000-0000-00000000000b';

\echo ''
\echo '== 7. saving the same again leaves no version (expect 1) =='
select public.equipment_save('EQ-133', '{"model":"Probe model"}') is not null as ok;
select count(*) as versions from public.equipment_edits
 where equipment_id = 'EQ-133' and edited_by = 'bbbbbbbb-1201-0000-0000-00000000000b';

\echo ''
\echo '== 8. an unknown field is refused (expect ERROR: Not a field of a product: id) =='
savepoint s8;
select public.equipment_save('EQ-133', '{"id":"EQ-999"}');
rollback to savepoint s8;

\echo ''
\echo '== 9. restore puts the model back, and is kept too (expect Batec Hibrid 2 (Hybrid 2 Plus) | 2 | t) =='
select public.equipment_restore(
  (select id from public.equipment_edits where equipment_id = 'EQ-133' order by edited_at desc limit 1)
) is not null as ok;
select (select model from public.equipment where id = 'EQ-133') as model,
       (select count(*) from public.equipment_edits
         where equipment_id = 'EQ-133' and edited_by = 'bbbbbbbb-1201-0000-0000-00000000000b') as versions,
       (select restored_from is not null from public.equipment_edits
         where equipment_id = 'EQ-133' order by edited_at desc limit 1) as marked_restore;

\echo ''
\echo '== 10. an administrator adds one; it takes the next number (expect EQ-583) =='
select set_config('request.jwt.claims',
  '{"sub":"cccccccc-1201-0000-0000-00000000000c","role":"authenticated"}', true) is not null as ok;
select public.equipment_save(null,
  '{"category_id":"delta-road","manufacturer":"Probe Works","model":"Probe One"}') as added;

\echo ''
\echo '== 11. hidden, a member no longer reads it; an editor still does (expect 0 | 1) =='
select public.equipment_save('EQ-583', '{"hidden":true}') is not null as ok;
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-1201-0000-0000-00000000000a","role":"authenticated"}', true) is not null as ok;
select count(*) as member_sees from public.equipment where id = 'EQ-583';
select set_config('request.jwt.claims',
  '{"sub":"bbbbbbbb-1201-0000-0000-00000000000b","role":"authenticated"}', true) is not null as ok;
select count(*) as editor_sees from public.equipment where id = 'EQ-583';

\echo ''
\echo '== 12. a picture: an editor may upload one, a member may not (expect t | f) =='
select public.equipment_photo_is_writable('equipment/EQ-133/a.webp') as editor;
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-1201-0000-0000-00000000000a","role":"authenticated"}', true) is not null as ok;
select public.equipment_photo_is_writable('equipment/EQ-133/a.webp') as member;

\echo ''
\echo '== 13. a mentor saves directly (20261203220000) (expect t | EQ-134) =='
select set_config('request.jwt.claims',
  '{"sub":"eeeeeeee-1201-0000-0000-00000000000e","role":"authenticated"}', true) is not null as ok;
select public.can_edit_equipment() as mentor_edits,
       public.equipment_save('EQ-134', '{"notes":"Probe note"}') as saved;

-- ---------------------------------------------- suggestions (20261203230000)
\echo ''
\echo '== 14. a member suggests a change; only what differs is kept (expect {summary}) =='
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-1201-0000-0000-00000000000a","role":"authenticated"}', true) is not null as ok;
select public.equipment_suggest('EQ-135',
  jsonb_build_object('summary', 'Probe summary', 'model', (select model from public.equipment where id = 'EQ-135')),
  'From the maker''s brochure') is not null as ok;
select array(select jsonb_object_keys(fields)) as kept
  from public.equipment_suggestions where suggested_by = 'aaaaaaaa-1201-0000-0000-00000000000a';

\echo ''
\echo '== 15. nor the picture, nor hiding, nor nothing (expect three ERRORs) =='
savepoint s15a; select public.equipment_suggest('EQ-135', '{"hidden":true}'); rollback to savepoint s15a;
savepoint s15b; select public.equipment_suggest('EQ-135', '{"photo_path":null}'); rollback to savepoint s15b;
savepoint s15c;
select public.equipment_suggest('EQ-135',
  jsonb_build_object('summary', (select summary from public.equipment where id = 'EQ-135')));
rollback to savepoint s15c;

\echo ''
\echo '== 16. the member cannot decide it, nor see the waiting list (expect ERROR, then 0) =='
savepoint s16;
select public.equipment_decide((select id from public.equipment_suggestions
  where suggested_by = 'aaaaaaaa-1201-0000-0000-00000000000a' limit 1), true);
rollback to savepoint s16;
select count(*) as waiting_seen from public.equipment_suggestions_waiting();

\echo ''
\echo '== 17. a mentor approves: saved as theirs, History names Ana (expect Probe summary | Ana (a member) | approved) =='
select set_config('request.jwt.claims',
  '{"sub":"eeeeeeee-1201-0000-0000-00000000000e","role":"authenticated"}', true) is not null as ok;
select public.equipment_decide((select id from public.equipment_suggestions_waiting() limit 1), true, 'Thanks');
select (select summary from public.equipment where id = 'EQ-135') as summary,
       (select h.suggester_name from public.equipment_history('EQ-135') h limit 1) as suggested_by,
       (select status from public.equipment_suggestions
         where suggested_by = 'aaaaaaaa-1201-0000-0000-00000000000a' limit 1) as status;

\echo ''
\echo '== 18. a mentor Ana blocked does not see her next one; an administrator does (expect 0 | 1) =='
reset role;
insert into public.member_blocks (blocker_id, blocked_id) values
  ('aaaaaaaa-1201-0000-0000-00000000000a', 'eeeeeeee-1201-0000-0000-00000000000e');
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-1201-0000-0000-00000000000a","role":"authenticated"}', true) is not null as ok;
select public.equipment_suggest('EQ-136', '{"notes":"Probe 2"}') is not null as ok;
select set_config('request.jwt.claims',
  '{"sub":"eeeeeeee-1201-0000-0000-00000000000e","role":"authenticated"}', true) is not null as ok;
select count(*) as mentor_sees from public.equipment_suggestions_waiting();
select set_config('request.jwt.claims',
  '{"sub":"cccccccc-1201-0000-0000-00000000000c","role":"authenticated"}', true) is not null as ok;
select count(*) as admin_sees from public.equipment_suggestions_waiting();

\echo ''
\echo '== 19. declined, Ana reads the word (expect declined | Already listed) =='
select public.equipment_decide((select id from public.equipment_suggestions_waiting() limit 1), false, 'Already listed');
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-1201-0000-0000-00000000000a","role":"authenticated"}', true) is not null as ok;
select status, decision_note from public.equipment_suggestions where equipment_id = 'EQ-136';

\echo ''
\echo '== 20. and her bell says both, nobody named (20261204000000) (expect approved | Thanks | /chat/wiki/EQ-135 | (null), then declined | Already listed | /chat/wiki/EQ-136 | (null)) =='
select detail, excerpt, url, actor_name from public.my_notifications() where kind = 'wiki_suggestion' order by detail;

\echo ''
\echo '== 21. nobody else reads them (expect 0) =='
select set_config('request.jwt.claims',
  '{"sub":"cccccccc-1201-0000-0000-00000000000c","role":"authenticated"}', true) is not null as ok;
select count(*) as admin_sees from public.my_notifications() where kind = 'wiki_suggestion';

\echo ''
\echo '== 22. makers (20261217160000): a member reads them, cannot change one (expect 70: the 69 and step 10's; then ERROR: Only administrators, org admins and mentors can change the equipment wiki.) =='
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-1201-0000-0000-00000000000a","role":"authenticated"}', true) is not null as ok;
select count(*) as makers from public.equipment_makers;
savepoint s22;
select public.equipment_maker_save('sport-on', '{"about":"Probe"}');
rollback to savepoint s22;

\echo ''
\echo '== 23. a product saved with another spelling takes the listed one; an unlisted maker is added (expect PRO ACTIV Reha-Technik | probe-bikes) =='
select set_config('request.jwt.claims',
  '{"sub":"eeeeeeee-1201-0000-0000-00000000000e","role":"authenticated"}', true) is not null as ok;
select public.equipment_save('EQ-137', '{"manufacturer":"pro activ reha-technik"}') is not null as ok;
select public.equipment_save(null, '{"category_id":"delta-road","manufacturer":"Probe Bikes","model":"Probe"}') is not null as ok;
select (select manufacturer from public.equipment where id = 'EQ-137') as maker,
       (select slug from public.equipment_makers where name = 'Probe Bikes') as added;

\echo ''
\echo '== 24. renamed to a listed maker, the two merge, with a version kept (expect Sport-On | 0 | {manufacturer}) =='
select public.equipment_maker_save('probe-bikes', '{"name":"sport-on"}');
select (select manufacturer from public.equipment where model = 'Probe') as maker,
       (select count(*) from public.equipment_makers where slug = 'probe-bikes') as left_over,
       (select h.changed from public.equipment_history((select id from public.equipment where model = 'Probe')) h limit 1) as changed;

rollback;
