-- ============================================================================
-- Probe: a link to the address takes the account back (20261104120000,
-- 20261222110000, 20261225050000)
-- ============================================================================
-- Every check prints PASS or raises FAIL; a refusal prints its SQLSTATE.
-- Auth empties recovery_token when a link is used; this does the same. All of it
-- is one moment to now(), so pg_temp.later() moves an account's notes back.
--
--   docker run --rm -i --network host -e PGPASSWORD=postgres postgres:17-alpine \
--     psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f - < supabase/tests/reset-link-proves-email.sql
--
-- One transaction, rolled back.
-- ============================================================================

\set ON_ERROR_STOP on
\set VERBOSITY terse
\pset pager off

begin;

create function pg_temp.id(who text) returns uuid language sql as $$
  select ('aaaaaaaa-1107-0000-0000-00000000000'
          || case who when 'u' then '1' when 'p' then '2' when 'h' then '3' when 'k' then '4' when 'o' then '5' when 'n' then '6' end)::uuid;
$$;

-- u unproven, p proven, h unproven with a hand-off, k unproven with a pairing,
-- o unproven, n unproven with a number given before codes.
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, encrypted_password, recovery_token)
select pg_temp.id(x), '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'reset-' || x || '@probe.test', now(), 'hash-' || x, 'token-' || x
  from unnest(array['u', 'p', 'h', 'k', 'o', 'n']) x;
insert into public.members (id, type, status, display_name, birth_date, level_range, state, is_admin)
select pg_temp.id(x), 'peer', 'active', 'Probe ' || x, '1980-01-01', 'T1–T6', 'CA', false
  from unnest(array['u', 'p', 'h', 'k', 'o', 'n']) x;
insert into private.unproven_emails (account)
select pg_temp.id(x) from unnest(array['u', 'h', 'k', 'o', 'n']) x;
insert into auth.sessions (id, user_id)
select pg_temp.id(x), pg_temp.id(x) from unnest(array['u', 'p', 'h', 'k', 'o', 'n']) x;

insert into public.organizations (id, short_code, name, joins_need_approval)
values ('bbbbbbbb-1107-0000-0000-000000000001', 'RSTX', 'Probe Reset Org', false);
insert into public.events (id, title, start_time, organization_id, audience)
values ('cccccccc-1107-0000-0000-000000000001', 'Probe reset meet-up', now() + interval '3 days',
        'bbbbbbbb-1107-0000-0000-000000000001', 'club');
insert into public.event_registrations (event_id, name, email, phone, status)
values ('cccccccc-1107-0000-0000-000000000001', 'The address''s owner', 'reset-u@probe.test', '5550100', 'going');

insert into public.home_screen_handoffs (code_hash, user_id, expires_at, session_id)
values (encode(extensions.digest('probe-code', 'sha256'), 'hex'), pg_temp.id('h'), now() + interval '5 minutes', pg_temp.id('h')),
       (encode(extensions.digest('probe-code-p', 'sha256'), 'hex'), pg_temp.id('p'), now() + interval '5 minutes', pg_temp.id('p'));
insert into public.home_screen_pairings (pairing_hash, user_id, expires_at, session_id)
values (encode(extensions.digest('probe-pairing', 'sha256'), 'hex'), pg_temp.id('k'), now() + interval '5 minutes', pg_temp.id('k'));
insert into public.home_screen_handoffs (code_hash, user_id, expires_at, session_id)
select encode(extensions.digest(c, 'sha256'), 'hex'), pg_temp.id('o'), now() + interval '5 minutes', pg_temp.id('o')
  from unnest(array['probe-code-o1', 'probe-code-o2', 'probe-code-o3']) c;
update public.members set phone = '15550109922' where id = pg_temp.id('n');
insert into private.numbers_given_before_codes (member_id, phone) values (pg_temp.id('n'), '15550109922')
on conflict (member_id) do update set phone = excluded.phone, claimed_at = null;

-- Other ways in, left on u and p before the link.
insert into auth.identities (id, provider_id, user_id, identity_data, provider, created_at, updated_at)
select gen_random_uuid(), 'probe-other-' || x, pg_temp.id(x), '{"sub":"x","email":"other@probe.test"}', 'google', now(), now()
  from unnest(array['u', 'p']) x;
insert into public.push_subscriptions (endpoint, member_id)
select 'apns:sandbox:' || repeat(case x when 'u' then 'a1' else 'b1' end, 32), pg_temp.id(x)
  from unnest(array['u', 'p']) x;

create function pg_temp.check_true(ok boolean, label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create function pg_temp.refused_as_member(statement text, expected text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.id('u'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute statement;
  reset role;
  raise exception 'FAIL: accepted %', statement;
exception when others then
  reset role;
  if sqlstate = expected then raise notice 'PASS: refused (%) %', sqlstate, left(statement, 80); return; end if;
  raise;
end $$;
create function pg_temp.unproven(who text) returns boolean language sql as $$
  select exists (select 1 from private.unproven_emails where account = pg_temp.id(who));
$$;
create function pg_temp.sessions(who text) returns bigint language sql as $$
  select count(*) from auth.sessions where user_id = pg_temp.id(who);
$$;
create function pg_temp.has_password(who text) returns boolean language sql as $$
  select encrypted_password is not null from auth.users where id = pg_temp.id(who);
$$;
create function pg_temp.others(who text) returns bigint language sql as $$
  select (select count(*) from auth.identities where user_id = pg_temp.id(who) and provider = 'google')
       + (select count(*) from public.push_subscriptions where member_id = pg_temp.id(who));
$$;
create function pg_temp.new_link(who text, token text) returns void language sql as $$
  update auth.users set recovery_token = token, recovery_sent_at = now() where id = pg_temp.id(who);
  delete from auth.one_time_tokens where user_id = pg_temp.id(who);
  insert into auth.one_time_tokens (id, user_id, token_type, token_hash, relates_to)
  select gen_random_uuid(), id, 'recovery_token', token, email from auth.users where id = pg_temp.id(who);
$$;
create function pg_temp.use_link(who text) returns void language sql as $$
  update auth.users set recovery_token = '' where id = pg_temp.id(who);
$$;
create function pg_temp.link_refused(who text) returns boolean language plpgsql as $$
begin perform pg_temp.use_link(who); return false; exception when raise_exception then return true; end $$;
create function pg_temp.later(who text) returns void language sql as $$
  update private.home_screen_sign_ins
     set at = at - interval '1 minute', over_at = over_at - interval '1 minute' where account = pg_temp.id(who);
$$;

\echo '== nobody notes a hand-off themselves =='
select pg_temp.refused_as_member($q$select public.name_hand_off_token('probe-code', 'token')$q$, '42501');
select pg_temp.refused_as_member($q$select * from private.home_screen_sign_ins$q$, '42501');

\echo '== a new link proves nothing =='
update auth.users set recovery_token = 'token-u2' where id = pg_temp.id('u');
select pg_temp.check_true(pg_temp.unproven('u') and pg_temp.sessions('u') = 1, 'a token replaced is not a link used');

\echo '== nor does a password changed, which empties it too =='
update auth.users set encrypted_password = 'another', recovery_token = '', recovery_sent_at = null
 where id = pg_temp.id('u');
select pg_temp.check_true(pg_temp.unproven('u') and pg_temp.sessions('u') = 1, 'still unproven, still signed in');
select pg_temp.new_link('u', 'token-u3');
select pg_temp.later('u');

\echo '== the reset link =='
-- Not finished yet: a sign-in with its code given out, the link being opened
-- now by a PKCE client, a Google being added, and a texted code.
insert into auth.flow_state (id, user_id, linking_target_id, auth_code_issued_at, provider_type, authentication_method, created_at, updated_at)
values (gen_random_uuid(), pg_temp.id('u'), null, now(), 'probe-given', 'oauth', now(), now()),
       (gen_random_uuid(), pg_temp.id('u'), null, null, 'probe-opened', 'recovery', now(), now()),
       (gen_random_uuid(), null, pg_temp.id('u'), null, 'probe-added', 'oauth', now(), now());
update auth.users set confirmation_token = 'texted', confirmation_sent_at = now() where id = pg_temp.id('u');
select pg_temp.use_link('u');
select pg_temp.check_true(not pg_temp.unproven('u'), 'using it proves the address');
select pg_temp.check_true(pg_temp.sessions('u') = 0, 'and ends every session from before it');
select pg_temp.check_true(not pg_temp.has_password('u') and pg_temp.others('u') = 0,
  'and the password, the other sign-ins and the phones told');
select pg_temp.check_true(
  (select member_id from public.event_registrations where email = 'reset-u@probe.test') = pg_temp.id('u'),
  'and the registration made with it is theirs');
select pg_temp.new_link('p', 'link-p');
select pg_temp.check_true(
  (select array_agg(provider_type order by provider_type) from auth.flow_state
    where user_id = pg_temp.id('u') or linking_target_id = pg_temp.id('u')) = array['probe-opened']
  and exists (select 1 from auth.flow_state where provider_type = 'probe-added')
  and (select confirmation_token = '' and confirmation_sent_at is null and email_confirmed_at is not null
         from auth.users where id = pg_temp.id('u')),
  'and what was not finished, but not the link being opened');
select pg_temp.use_link('p');
select pg_temp.check_true(pg_temp.sessions('p') = 1, 'a proved account keeps its sessions');
select pg_temp.check_true(pg_temp.has_password('p') and pg_temp.others('p') = 2, 'and everything else');
delete from auth.sessions where user_id = pg_temp.id('p');
select pg_temp.check_true(public.start_home_screen_handoff('probe-code-p') is null,
  'a hand-off ends with the session that made it');

\echo '== a hand-off''s token, once named, is not the reset link =='
select pg_temp.check_true(public.start_home_screen_handoff('probe-code') = 'reset-h@probe.test', 'a hand-off started');
select pg_temp.new_link('h', 'hand-off-h');
select pg_temp.check_true(public.name_hand_off_token('probe-code', 'hand-off-h'), 'and named');
select pg_temp.later('h');
select pg_temp.use_link('h');
select pg_temp.check_true(pg_temp.unproven('h') and pg_temp.sessions('h') = 1, 'its token proves nothing');
select pg_temp.check_true(public.start_home_screen_pairing('probe-pairing') = 'reset-k@probe.test', 'a pairing started');
select pg_temp.new_link('k', 'hand-off-k');
select pg_temp.check_true(public.name_hand_off_token('probe-pairing', 'hand-off-k'), 'and named');
select pg_temp.later('k');
select pg_temp.use_link('k');
select pg_temp.check_true(pg_temp.unproven('k') and pg_temp.sessions('k') = 1, 'nor does a pairing''s');

\echo '== nor is a claimed number''s =='
select pg_temp.check_true((select email from public.claim_number_for_sign_in('15550109922')) = 'reset-n@probe.test', 'a number claimed');
select pg_temp.new_link('n', 'claim-n');
select pg_temp.check_true(public.name_hand_off_token('15550109922', 'claim-n'), 'and named');
select pg_temp.later('n');
select pg_temp.use_link('n');
select pg_temp.check_true(pg_temp.unproven('n') and pg_temp.sessions('n') = 1, 'its token proves nothing');

\echo '== two at once: each is only its own, and only the account''s latest is named =='
select public.start_home_screen_handoff('probe-code-o1'), public.start_home_screen_handoff('probe-code-o2');
select pg_temp.new_link('o', 'hand-off-o1');
select pg_temp.new_link('o', 'hand-off-o2');
select pg_temp.check_true(not public.name_hand_off_token('probe-code-o1', 'hand-off-o1'), 'one replaced is not handed out');
select pg_temp.check_true(public.name_hand_off_token('probe-code-o2', 'hand-off-o2'), 'the latest is');

\echo '== the owner''s own link after a hand-off: refused at first, and works when no request can be mixed up =='
select pg_temp.new_link('o', 'owners-link-o');
select pg_temp.check_true(pg_temp.link_refused('o') and pg_temp.unproven('o'), 'refused, and unused');
select pg_temp.later('o');
select public.start_home_screen_handoff('probe-code-o3');
select pg_temp.use_link('o');
select pg_temp.check_true(not pg_temp.unproven('o') and pg_temp.sessions('o') = 0, 'then it takes the account back');
select pg_temp.new_link('o', 'hand-off-o3');
select pg_temp.check_true(not public.name_hand_off_token('probe-code-o3', 'hand-off-o3'),
  'and a hand-off under way then is not handed out');

\echo '== a link counts for the address it was emailed to =='
select pg_temp.new_link('k', 'link-k');
update auth.users set email = 'reset-k2@probe.test' where id = pg_temp.id('k');
select pg_temp.later('k');
select pg_temp.check_true(pg_temp.link_refused('k') and pg_temp.unproven('k'), 'not for one it was changed to');

\echo '== nor once every token of the account was used or cancelled =='
select pg_temp.new_link('k', 'link-k2');
delete from auth.one_time_tokens where user_id = pg_temp.id('k');
select pg_temp.later('k');
select pg_temp.check_true(pg_temp.link_refused('k') and pg_temp.unproven('k'), 'refused, not let in with nothing taken back');

\echo '== a registration for a cancelled date stops nobody =='
insert into public.event_registrations (event_id, name, email, phone, status)
values ('cccccccc-1107-0000-0000-000000000001', 'The address''s owner', 'reset-n@probe.test', '5550100', 'going');
update public.events set cancelled_at = now() where id = 'cccccccc-1107-0000-0000-000000000001';
select pg_temp.new_link('n', 'link-n');
select pg_temp.later('n');
select pg_temp.use_link('n');
select pg_temp.check_true(not pg_temp.unproven('n'), 'the link takes the account back');

\echo '== a number joined with by a texted link: the first texted code ends what was before =='
update auth.users set phone = '15550109911', phone_confirmed_at = now() - interval '1 day', encrypted_password = 'link'
 where id = pg_temp.id('h');
select pg_temp.check_true(public.note_texted_join(pg_temp.id('h')), 'noted');
update auth.users set phone_confirmed_at = now() where id = pg_temp.id('h');
select pg_temp.check_true(pg_temp.sessions('h') = 0 and not pg_temp.has_password('h'), 'the first ends it');
insert into auth.sessions (id, user_id) values (pg_temp.id('h'), pg_temp.id('h'));
update auth.users set phone_confirmed_at = now() + interval '1 minute' where id = pg_temp.id('h');
select pg_temp.check_true(pg_temp.sessions('h') = 1, 'the next does not');

\echo '== done: every line above PASS =='
rollback;
