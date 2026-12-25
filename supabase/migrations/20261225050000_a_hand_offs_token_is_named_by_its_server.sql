-- ============================================================================
-- A hand-off's token is named by the server that made it
-- ============================================================================
-- home-screen-handoff and claim-number sign somebody in with a token from
-- Auth that nobody was emailed, so it says nothing about the address. Which
-- tokens those are was worked out from when they were made (20261222110000).
-- Now the function says so:
--
--   - It starts a hand-off (start_*, claim_number_for_sign_in), which opens
--     one record; asks Auth for the token; and names it on that record
--     (name_hand_off_token) before it answers. Not named, not handed out.
--   - A token is named only while it is the account's own latest, its session
--     is signed in, and nobody has taken the account back since it started.
--   - Auth finds a link's account first and locks it after, so the token a
--     trigger sees may have come in between. Where that cannot be ruled out
--     the link is refused, still unused, and works again seconds later. Only
--     for an unproven address: a proven account is never touched.
--   - A link counts for the address it was emailed to, no other, and not in
--     the ten seconds after that address changed.
--
-- Also: what takes an account's locks takes the account first, then its note,
-- its sessions, and the rest; a registration for a cancelled date stays as it
-- is instead of stopping a sign-in; and taking an account back ends a number
-- waiting to be claimed, a texted code, and a sign-in not yet finished.
--
-- The functions the two edge functions called have new names, so an older
-- copy of either with this database, or a newer copy with the database before
-- it, hands out nothing, uses no code up, and the person signs in by hand.
-- Deploy both, and invite-signup, straight after this.
--
-- Takes no lock on Auth's tables. It stops, changing nothing, when what it
-- changes is not as 20261222110000 left it, or after two seconds' wait.
-- Undo: supabase/undo/20261225050000.sql.
-- ============================================================================

set local lock_timeout = '2s';

-- ------------------------------------------------- is all as expected here --
do $$
declare
  wrong text;
begin
  select string_agg(e.fn, ', ') into wrong
    from (values
      ('private.claim_event_registrations_for(uuid)', '50c0035bab3feeb68ec021430719a8a2'),
      ('private.email_unproven(uuid)', '18a9d909a4312048ebcc4964b276d222'),
      ('private.end_ways_in(uuid)', 'b4c0dcd4875e64dd2d739a38e487c819'),
      ('private.hold_unproven(uuid)', '0ed013e56a89b261cea4b77f81ca59f1'),
      ('private.my_session_is_live()', '69cf3081d6b9ec734a18288e4a8e3362'),
      ('private.note_hand_off_token()', '0ad6c96499f752fd73e8b4943670bc4e'),
      ('private.note_home_screen_sign_in(uuid)', 'fa6c4fdec6fe6f32420ffedce4173f98'),
      ('private.provider_proves_email()', '8fc40a844b8ca28a39b8b8ea10865857'),
      ('private.reset_link_proves_email()', 'f9a23ab452a0ff3f804c6fef0b912a1c'),
      ('private.take_back_by_email(uuid, uuid)', '8759d6249aba9976d6936d347cf58a89'),
      ('private.texted_code_proves_number()', 'e66d557008d5dfef6d0f3aa8607d466d'),
      ('public.change_unproven_email(uuid, text)', '43c8120de31524b395b382fb8e3f4ef1'),
      ('public.claim_number_given_before_codes(text)', '4501af751e84240c60027ce23396afbc'),
      ('public.decline_email_proof(uuid, text)', '35e1f74386f3b8009e45f740bf102a07'),
      ('public.delete_my_account()', 'a95b0df684f3eb68424267ad153aaa4e'),
      ('public.issue_app_handoff()', '565eb1642e28064a14f2b84c8ee3ba14'),
      ('public.issue_app_handoff_for(text)', '5cd0b04bfcde0e50da37948400f1f49e'),
      ('public.issue_home_screen_handoff()', '8aec032ca26a9b0acb54635c690f8158'),
      ('public.pair_home_screen_app(text)', '17a7db1b37fcf0e2252ea1a790b84470'),
      ('public.push_subscribe(text, text, text, text)', '6a478e34ee3a7c99e1761374336e1765'),
      ('public.push_subscribe_app(text, text, text)', '031b7ebcff0f49acd78ccfbfcaf631a5'),
      ('public.push_subscribe_fcm(text, uuid, text)', '0845e38e6a6d8560dd88e38b7bc42630'),
      ('public.redeem_app_handoff(text, text)', '0174a8c0168145e0b84058c90488f760'),
      ('public.redeem_home_screen_handoff(text)', '813d732c476d3281855f13bfa724696e'),
      ('public.redeem_home_screen_pairing(text)', 'cbac9f293ee7215c0381b98ebcd21951'),
      ('public.start_email_proof(uuid, text, boolean)', 'c30415fd63e668e9e5c223528be7fdc7')
    ) e(fn, was)
    left join pg_catalog.pg_proc p on p.oid = to_regprocedure(e.fn)
   -- Live has push_subscribe_app with a variable by another name.
   where p.oid is null
      or md5(p.prosrc) not in (e.was, case when p.proname = 'push_subscribe_app'
                                           then '71f8ed852ee5afa788e11cbf8f8d0481' else e.was end)
      or not p.prosecdef or p.proowner <> current_user::regrole;
  if wrong is not null then
    raise exception 'Not as 20261222110000 left them: %', wrong;
  end if;

  select string_agg(e.tab || ' ' || e.may, ', ') into wrong
    from (values
      ('auth.users', 'select'), ('auth.users', 'update'), ('auth.users', 'delete'),
      ('auth.sessions', 'select'), ('auth.sessions', 'update'), ('auth.sessions', 'delete'),
      ('auth.identities', 'select'), ('auth.identities', 'delete'),
      ('auth.one_time_tokens', 'select'), ('auth.one_time_tokens', 'delete'),
      ('auth.webauthn_credentials', 'select'), ('auth.webauthn_credentials', 'delete'),
      ('auth.flow_state', 'select'), ('auth.flow_state', 'update'), ('auth.flow_state', 'delete')
    ) e(tab, may)
   where to_regclass(e.tab) is null
      or not has_table_privilege(to_regclass(e.tab), e.may)
      or row_security_active(to_regclass(e.tab));
  if wrong is not null then
    raise exception 'Not allowed, or not there: %', wrong;
  end if;

  select string_agg(e.tab || '.' || e.col, ', ') into wrong
    from (values
      ('auth.webauthn_credentials', 'user_id'), ('auth.one_time_tokens', 'relates_to'),
      ('auth.one_time_tokens', 'token_hash'), ('auth.one_time_tokens', 'token_type'),
      ('auth.flow_state', 'user_id'), ('auth.flow_state', 'linking_target_id'),
      ('auth.flow_state', 'auth_code_issued_at')
    ) e(tab, col)
   where not exists (
     select 1 from pg_catalog.pg_attribute a
      where a.attrelid = to_regclass(e.tab) and a.attname = e.col and not a.attisdropped);
  if wrong is not null then
    raise exception 'No column: %', wrong;
  end if;

  select string_agg(e.trig, ', ') into wrong
    from (values
      ('auth.users', 'note_hand_off_token', 'private.note_hand_off_token()'),
      ('auth.users', 'reset_link_proves_email', 'private.reset_link_proves_email()'),
      ('auth.users', 'texted_code_proves_number', 'private.texted_code_proves_number()'),
      ('auth.identities', 'provider_proves_email', 'private.provider_proves_email()')
    ) e(tab, trig, fn)
   where not exists (
     select 1 from pg_catalog.pg_trigger t
      where t.tgrelid = to_regclass(e.tab) and t.tgname = e.trig
        and t.tgfoid = to_regprocedure(e.fn) and t.tgenabled in ('O', 'A'));
  if wrong is not null then
    raise exception 'No trigger, or off: %', wrong;
  end if;
end;
$$;

-- ----------------------------------------------------- one record a hand-off --
-- The only table locked, and first, so nothing here waits holding another.
do $$ begin
  lock table private.home_screen_sign_ins in access exclusive mode;
end $$;

alter table private.home_screen_sign_ins
  drop constraint home_screen_sign_ins_pkey,
  add column hand_off text unique,
  add column session_id uuid,
  add column over_at timestamptz;
create index home_screen_sign_ins_account_idx on private.home_screen_sign_ins (account);

comment on table private.home_screen_sign_ins is
  'Tokens that say nothing about the address: one row for each hand-off, for a link sent to an address since changed, and for each change of address or account taken back. Kept two days (20261225050000).';
comment on column private.home_screen_sign_ins.hand_off is
  'While its token is not named: the hash of the code, secret or number that started it.';
comment on column private.home_screen_sign_ins.token_hash is
  'Its token, once named; at is then when.';
comment on column private.home_screen_sign_ins.session_id is
  'The session that made the code; null for a number claimed.';
comment on column private.home_screen_sign_ins.over_at is
  'When its token was used or replaced.';

-- Hand-offs from before this, whose tokens nobody named. The token an account
-- has now is taken for a hand-off's; one still being made, for as long as any
-- token lasts, leaves no emailed link counted.
delete from private.home_screen_sign_ins h
 where h.at < now() - interval '1 day' or not private.email_unproven(h.account);
insert into private.home_screen_sign_ins (account, over_at)
select h.account, now() + interval '1 day'
  from private.home_screen_sign_ins h
 where h.at > now() - interval '10 minutes';
update private.home_screen_sign_ins h
   set at = now(), token_hash = coalesce(nullif(u.recovery_token, ''), h.token_hash)
  from auth.users u
 where u.id = h.account and h.over_at is null;
delete from private.home_screen_sign_ins h where h.over_at is null and h.token_hash is null;

-- ------------------------------------------------------------- the locks --
-- The account, then its note. Only an unproven account is locked.
create or replace function private.hold_unproven(p_account uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not private.email_unproven(p_account) then
    return false;
  end if;
  perform 1 from auth.users u where u.id = p_account for no key update;
  perform 1 from private.unproven_emails u where u.account = p_account for update;
  return found;
end;
$$;

-- Whether the session is signed in, and it cannot end until this transaction
-- does. Not for a caller that holds the account: a session being refreshed
-- waits for that.
create function private.hold_session(p_account uuid, p_session uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform 1 from auth.sessions s
    where s.id = p_session and s.user_id = p_account for key share;
  return found;
end;
$$;
revoke all on function private.hold_session(uuid, uuid) from public, anon, authenticated, service_role;

-- ------------------------------------------------------ a hand-off starts --
-- It waits for whatever is changing the account before it holds anything, then
-- looks whether the session is still there. Naming looks again.
create function private.hand_off_key(p_secret text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(btrim(p_secret), 'sha256'), 'hex');
$$;
revoke all on function private.hand_off_key(text) from public, anon, authenticated, service_role;

-- Its record, and the address to ask Auth for a token by.
create function private.start_hand_off(p_key text, p_account uuid, p_session uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  delete from private.home_screen_sign_ins h
   where h.ctid = any (array(
     select o.ctid from private.home_screen_sign_ins o
      where o.at < now() - interval '2 days'
        and coalesce(o.over_at, o.at) < now() - interval '2 days'
      for update skip locked));
  -- The same secret again, its last token never named.
  delete from private.home_screen_sign_ins h where h.hand_off = p_key;
  insert into private.home_screen_sign_ins (account, hand_off, session_id)
  values (p_account, p_key, p_session);
  return private.confirmed_email(p_account);
end;
$$;
revoke all on function private.start_hand_off(text, uuid, uuid) from public, anon, authenticated, service_role;

drop function public.redeem_home_screen_handoff(text);
drop function public.redeem_app_handoff(text, text);
drop function public.redeem_home_screen_pairing(text);

create function public.start_home_screen_handoff(code text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  key text := private.hand_off_key(code);
  who uuid;
  made_by uuid;
begin
  select h.user_id, h.session_id into who, made_by
    from public.home_screen_handoffs h
   where h.code_hash = key and h.expires_at > now() and h.challenge is null;
  perform 1 from auth.users u where u.id = who for share;
  if who is null or not exists (
    select 1 from auth.sessions s where s.id = made_by and s.user_id = who
  ) then
    return null;
  end if;
  delete from public.home_screen_handoffs h where h.code_hash = key;
  if not found then
    return null;
  end if;
  return private.start_hand_off(key, who, made_by);
end;
$$;
revoke all on function public.start_home_screen_handoff(text) from public, anon, authenticated;
grant execute on function public.start_home_screen_handoff(text) to service_role;

create function public.start_app_handoff(code text, verifier text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  key text := private.hand_off_key(code);
  who uuid;
  made_by uuid;
  bound text;
begin
  select h.user_id, h.session_id, h.challenge into who, made_by, bound
    from public.home_screen_handoffs h
   where h.code_hash = key and h.expires_at > now();
  perform 1 from auth.users u where u.id = who for share;
  if who is null or not exists (
    select 1 from auth.sessions s where s.id = made_by and s.user_id = who
  ) then
    return null;
  end if;
  -- Used up by a wrong secret too.
  delete from public.home_screen_handoffs h where h.code_hash = key;
  if not found
     or (bound is not null and bound is distinct from private.hand_off_key(coalesce(verifier, ''))) then
    return null;
  end if;
  return private.start_hand_off(key, who, made_by);
end;
$$;
revoke all on function public.start_app_handoff(text, text) from public, anon, authenticated;
grant execute on function public.start_app_handoff(text, text) to service_role;

create function public.start_home_screen_pairing(secret text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  key text := private.hand_off_key(secret);
  who uuid;
  made_by uuid;
begin
  select p.user_id, p.session_id into who, made_by
    from public.home_screen_pairings p
   where p.pairing_hash = key and p.expires_at > now();
  perform 1 from auth.users u where u.id = who for share;
  if who is null or not exists (
    select 1 from auth.sessions s where s.id = made_by and s.user_id = who
  ) then
    return null;
  end if;
  delete from public.home_screen_pairings p where p.pairing_hash = key and p.user_id = who;
  if not found then
    return null;
  end if;
  return private.start_hand_off(key, who, made_by);
end;
$$;
revoke all on function public.start_home_screen_pairing(text) from public, anon, authenticated;
grant execute on function public.start_home_screen_pairing(text) to service_role;

-- ---------------------------------------------------------- and is named --
-- p_hand_off: the code, secret or number it was started with. True: the token
-- may be handed out.
create function public.name_hand_off_token(p_hand_off text, p_token text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  key text := private.hand_off_key(p_hand_off);
  who uuid;
begin
  select h.account into who from private.home_screen_sign_ins h where h.hand_off = key;
  if who is null or coalesce(p_token, '') = '' then
    return false;
  end if;
  -- Still the account's latest, and nothing changes that until this is saved.
  perform 1 from auth.users u
    where u.id = who and u.recovery_token = p_token for no key update;
  if not found then
    return false;
  end if;
  -- Taken back meanwhile, the record is gone.
  update private.home_screen_sign_ins h
     set token_hash = p_token, hand_off = null, at = clock_timestamp()
   where h.hand_off = key
     and h.account = who
     and (h.session_id is null or exists (
       select 1 from auth.sessions s where s.id = h.session_id and s.user_id = who));
  return found;
end;
$$;
revoke all on function public.name_hand_off_token(text, text) from public, anon, authenticated;
grant execute on function public.name_hand_off_token(text, text) to service_role;
comment on function public.name_hand_off_token(text, text) is
  'home-screen-handoff and claim-number, before they hand out a token. Handed out only on true (20261225050000).';

-- ------------------------------------------------------------ and is over --
-- A token used or replaced. When it was named, if it was a hand-off's; one not
-- known to have been emailed to the address the account has is noted as well.
create function private.token_is_over(p_account uuid, p_token text, p_address text)
returns timestamptz
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  named timestamptz;
begin
  update private.home_screen_sign_ins h
     set over_at = clock_timestamp()
   where h.account = p_account and h.token_hash = p_token and h.over_at is null
  returning h.at into named;
  if named is null and private.email_unproven(p_account) and not exists (
    select 1 from auth.one_time_tokens t
     where t.user_id = p_account
       and t.token_type::text = 'recovery_token'
       and t.token_hash = p_token
       and lower(t.relates_to) = lower(p_address)
  ) then
    insert into private.home_screen_sign_ins (account, token_hash, over_at)
    values (p_account, p_token, clock_timestamp());
  end if;
  return named;
end;
$$;
revoke all on function private.token_is_over(uuid, text, text) from public, anon, authenticated, service_role;

-- Leaves a token that is nobody's in place of none, so that a link's request
-- that found the account by one since over is refused (reset_link_proves_email)
-- and not taken for a link that says nothing.
create function private.end_links(p_account uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update auth.users
     set recovery_token = 'ended ' || gen_random_uuid()::text,
         recovery_sent_at = coalesce(recovery_sent_at, now() - interval '1 day')
   where id = p_account;
$$;
revoke all on function private.end_links(uuid) from public, anon, authenticated, service_role;

create or replace function private.note_hand_off_token()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- One already ended was noted then.
  if coalesce(old.recovery_token, '') <> '' and old.recovery_token not like 'ended %' then
    perform private.token_is_over(new.id, old.recovery_token, new.email::text);
  end if;
  return new;
end;
$$;

create or replace function private.reset_link_proves_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  named timestamptz := private.token_is_over(new.id, old.recovery_token, new.email::text);
  sent_to text;
begin
  -- Auth empties recovery_token for other reasons too: a password changed or
  -- every token cancelled (recovery_sent_at goes with it), an address changed.
  -- Only a link used empties it alone.
  if new.recovery_sent_at is distinct from old.recovery_sent_at
     or new.encrypted_password is distinct from old.encrypted_password
     or new.email is distinct from old.email then
    if private.email_unproven(new.id) then
      perform private.end_links(new.id);
    end if;
    return new;
  end if;
  -- Found before the account was taken back or its address changed, used after.
  if old.recovery_token like 'ended %' or exists (
    select 1 from private.home_screen_sign_ins h
     where h.account = new.id and h.token_hash = 'ended'
       and h.over_at > now() - interval '10 seconds'
  ) then
    raise exception 'That link has ended.';
  end if;
  if not private.hold_unproven(new.id) then
    return new;
  end if;

  if named is not null then
    -- A hand-off's own token says nothing about the address. It is handed out
    -- once named, so a request older than that came with another.
    if named >= now() then
      raise exception 'Another sign-in to this account is under way. Try again in a few seconds.';
    end if;
    perform private.end_links(new.id);
    return new;
  end if;

  select lower(t.relates_to) into sent_to
    from auth.one_time_tokens t
   where t.user_id = new.id
     and t.token_type::text = 'recovery_token'
     and t.token_hash = old.recovery_token;
  -- Every token of the account was used or cancelled since it was sent.
  if sent_to is null then
    raise exception 'That link has ended.';
  end if;
  if sent_to <> lower(new.email::text) then
    raise exception 'That link was sent to another address.';
  end if;
  -- The request may have found the account by a token that was over by the
  -- time it got here. now() is when it began, so it may take as long as it
  -- likes: the ten seconds are for Auth to save a new token over that one.
  if exists (
    select 1 from private.home_screen_sign_ins h
     where h.account = new.id and h.over_at > now() - interval '10 seconds'
  ) then
    raise exception 'Another sign-in to this account is under way. Try again in a few seconds.';
  end if;

  -- The link's own session is made after this, so it stays.
  perform private.take_back_by_email(new.id, null);
  return new;
end;
$$;

-- ------------------------------------------------------ changed where they are --
create function pg_temp.reword_times(fn regprocedure, was text, now_is text, times integer)
returns void
language plpgsql
as $$
declare
  body text := pg_get_functiondef(fn);
  found integer := (length(body) - length(replace(body, was, ''))) / length(was);
begin
  if found <> times then
    raise exception '% has % of "%", not %', fn, found, was, times;
  end if;
  execute replace(body, was, now_is);
end;
$$;

-- A link's request that found its account before Google, Apple or a texted code
-- took it back, or before its address changed, is refused.
-- And for ten seconds more, should a new link replace that token meanwhile.
-- The number goes before the sessions: it takes more of the account than the
-- rest does, and nothing else is held yet.
select pg_temp.reword_times('private.take_back_by_email(uuid, uuid)',
$w$  perform private.end_ways_in(p_account);$w$,
$w$  update auth.users set phone = null, phone_confirmed_at = null
   where id = p_account and phone is not null;
  perform private.end_ways_in(p_account);
  if p_keep_identity is not null then
    insert into private.home_screen_sign_ins (account, token_hash, over_at)
    values (p_account, 'ended', clock_timestamp());
  end if;$w$, 1);
select pg_temp.reword_times('private.take_back_by_email(uuid, uuid)',
$w$  perform private.claim_event_registrations_for(p_account);$w$,
$w$  if p_keep_identity is not null then
    perform private.end_links(p_account);
  end if;
  perform private.claim_event_registrations_for(p_account);$w$, 1);
select pg_temp.reword_times('private.texted_code_proves_number()',
$w$    perform private.end_ways_in(new.id);$w$,
$w$    perform private.end_ways_in(new.id);
    insert into private.home_screen_sign_ins (account, token_hash, over_at)
    values (new.id, 'ended', clock_timestamp());$w$, 1);
select pg_temp.reword_times('private.texted_code_proves_number()',
$w$    update auth.users set encrypted_password = null where id = new.id;$w$,
$w$    update auth.users set encrypted_password = null where id = new.id;
    perform private.end_links(new.id);$w$, 1);
-- A changed address is noted whether or not a token was waiting: a request may
-- have found the account by one emptied just before.
select pg_temp.reword_times('public.change_unproven_email(uuid, text)',
$w$  delete from private.email_proofs where account = p_account;$w$,
$w$  delete from private.email_proofs where account = p_account;
  insert into private.home_screen_sign_ins (account, over_at) values (p_account, clock_timestamp());
  perform private.end_links(p_account);$w$, 1);
-- What ends with the ways in is a hand-off still under way; the note of a token
-- that is over stays.
select pg_temp.reword_times('private.end_ways_in(uuid)',
  'delete from private.home_screen_sign_ins where account = p_account;',
  'delete from private.home_screen_sign_ins where account = p_account and hand_off is not null;', 1);
-- And a sign-in Auth finished but has not handed over, or a Google or Apple
-- being added. The first is only one whose code was given out: Auth still needs
-- the row of the link being opened now. The second is left with nobody to be
-- added to, not deleted: Auth still needs the row of the one being added now.
select pg_temp.reword_times('private.end_ways_in(uuid)',
$w$  delete from auth.one_time_tokens where user_id = p_account;$w$,
$w$  delete from auth.one_time_tokens where user_id = p_account;
  delete from auth.flow_state where user_id = p_account and auth_code_issued_at is not null;
  update auth.flow_state set linking_target_id = gen_random_uuid() where linking_target_id = p_account;$w$, 1);
-- A texted code still waiting goes too.
select pg_temp.reword_times('private.take_back_by_email(uuid, uuid)',
$w$         recovery_token = '',
$w$, $w$         confirmation_token = '',
         confirmation_sent_at = null,
         recovery_token = '',
$w$, 1);
-- A number typed on the profile before then is not the owner's to have claimed,
-- and what waited for the address never decides whether they get in.
select pg_temp.reword_times('private.take_back_by_email(uuid, uuid)',
$w$  perform private.claim_event_registrations_for(p_account);$w$,
$w$  update private.numbers_given_before_codes g set claimed_at = now()
   where g.member_id = p_account and g.claimed_at is null;
  begin
    perform private.claim_event_registrations_for(p_account);
  exception when others then
    raise warning 'take_back_by_email: registrations not claimed (%)', sqlstate;
  end;$w$, 1);

-- A registration for a cancelled date takes no change (20261127100000).
create function private.event_was_cancelled(p_event uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.events e where e.id = p_event and e.cancelled_at is not null);
$$;
revoke all on function private.event_was_cancelled(uuid) from public, anon, authenticated, service_role;
select pg_temp.reword_times('private.claim_event_registrations_for(uuid)',
  'lower(r.email::text) = address and r.member_id is null',
  $w$lower(r.email::text) = address and r.member_id is null
     and not private.event_was_cancelled(r.event_id)$w$, 5);

-- The account first, everywhere, and no more of it than Auth's own requests
-- leave room for.
select pg_temp.reword_times('private.provider_proves_email()',
  'new.user_id for update;', 'new.user_id for no key update;', 1);
select pg_temp.reword_times('public.change_unproven_email(uuid, text)',
  'u.id = p_account for update;', 'u.id = p_account for no key update;', 2);
select pg_temp.reword_times('public.decline_email_proof(uuid, text)',
$w$  select * into proof$w$, $w$  if not private.hold_unproven(p_account) then
    return false;
  end if;
  select * into proof$w$, 1);
select pg_temp.reword_times('public.delete_my_account()',
$w$begin
  if me is null$w$, $w$begin
  perform 1 from auth.users u where u.id = me for update;
  if me is null$w$, 1);
select pg_temp.reword_times('public.delete_my_account()',
$w$  select m.is_admin into me_admin$w$,
$w$  -- Then its sessions, before anything a request holding one may wait for.
  delete from auth.sessions where user_id = me;
  select m.is_admin into me_admin$w$, 1);
select pg_temp.reword_times(fn::regprocedure, 'not private.my_session_is_live()',
  $w$not private.hold_session(auth.uid(), nullif(auth.jwt() ->> 'session_id', '')::uuid)$w$, 1)
  from unnest(array['public.push_subscribe(text, text, text, text)',
                    'public.push_subscribe_app(text, text, text)',
                    'public.push_subscribe_fcm(text, uuid, text)']) fn;

select pg_temp.reword_times(fn::regprocedure,
$w$begin
  $w$ || was, $w$begin
  perform 1 from auth.users u where u.id = me for share;
  $w$ || was, 1)
  from (values
    ('public.issue_home_screen_handoff()', 'if me is null or'),
    ('public.issue_app_handoff()', '-- Only for a session still signed in'),
    ('public.issue_app_handoff_for(text)', 'if me is null or'),
    ('public.pair_home_screen_app(text)', 'if me is null or')) f(fn, was);

-- claim-number: a record as any hand-off, by the number, which is claimed once.
alter function public.claim_number_given_before_codes(text) rename to claim_number_for_sign_in;
select pg_temp.reword_times('public.claim_number_for_sign_in(text)',
  'perform private.note_home_screen_sign_in(v_member);',
  'perform private.start_hand_off(private.hand_off_key(p_phone), v_member, null);', 1);
select pg_temp.reword_times('public.claim_number_for_sign_in(text)',
$w$  select g.member_id, u.email
  into$w$, $w$  perform 1 from auth.users u
    where u.id in (select y.member_id from private.numbers_given_before_codes y where y.phone = p_phone)
    for update;
  select g.member_id, u.email
  into$w$, 1);

drop function private.note_home_screen_sign_in(uuid);
drop function pg_temp.reword_times(regprocedure, text, text, integer);
