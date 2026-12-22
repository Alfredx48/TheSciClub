-- ============================================================================
-- An account taken back is only its owner's
-- ============================================================================
-- Somebody who joins with nothing to wait for has not shown that the address
-- or number is theirs (20261104110000, 20261206120000). When its owner does,
-- by a link emailed to it, by Google or Apple, or by a texted code, the
-- account starts again with them:
--
--   - An unproven address: every way in from before goes. A proven account is
--     never touched by this.
--   - A number joined with by a texted link: the first texted code ends what
--     was signed in before it, once. An email, Google or Apple added to it
--     stays, to be seen and removed under Me.
--   - A Home Screen code or pairing works while the session that made it does.
--   - What counts as the emailed link being used is exactly that: not a
--     password changed, not a hand-off's own token.
--   - An address changed leaves no link to the old one working, and proving
--     and changing wait for each other.
--
-- No request the app makes is added. invite-signup notes a texted join; it is
-- deployed after this, and works with the database before this as it did.
-- ============================================================================

-- ------------------------------------------------------- what is remembered --
alter table public.home_screen_handoffs add column session_id uuid;
alter table public.home_screen_pairings add column session_id uuid;
-- The token made for a hand-off, by its hash, so only it is told apart.
alter table private.home_screen_sign_ins add column token_hash text;

create table private.texted_joins (
  account uuid primary key references auth.users (id) on delete cascade,
  at timestamptz not null default now()
);
alter table private.texted_joins enable row level security;
revoke all on table private.texted_joins from public, anon, authenticated, service_role;

create function public.note_texted_join(p_account uuid)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  insert into private.texted_joins (account)
  select u.id from auth.users u where u.id = p_account
  on conflict (account) do nothing;
  select exists (select 1 from auth.users u where u.id = p_account);
$$;
revoke all on function public.note_texted_join(uuid) from public, anon, authenticated;
grant execute on function public.note_texted_join(uuid) to service_role;

-- ---------------------------------------------------------- the ways in end --
-- Whether the address is unproven, held until this transaction ends so two
-- requests cannot both act on it.
create function private.hold_unproven(p_account uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform 1 from private.unproven_emails u where u.account = p_account for update;
  return found;
end;
$$;
revoke all on function private.hold_unproven(uuid) from public, anon, authenticated;

-- What signed somebody in, or tells their phone, without asking again.
create function private.end_ways_in(p_account uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  delete from auth.sessions where user_id = p_account;
  delete from auth.webauthn_credentials where user_id = p_account;
  delete from auth.one_time_tokens where user_id = p_account;
  delete from public.home_screen_handoffs where user_id = p_account;
  delete from public.home_screen_pairings where user_id = p_account;
  delete from private.home_screen_sign_ins where account = p_account;
  delete from public.push_subscriptions where member_id = p_account;
end;
$$;
revoke all on function private.end_ways_in(uuid) from public, anon, authenticated;

-- The address's owner has it. The notes go first: what follows empties
-- recovery_token, which must not read as a link used.
create function private.take_back_by_email(p_account uuid, p_keep_identity uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  delete from private.unproven_emails where account = p_account;
  delete from private.email_proofs where account = p_account;
  perform private.end_ways_in(p_account);
  delete from auth.identities
   where user_id = p_account
     and provider <> 'email'
     and id is distinct from p_keep_identity;
  update auth.users
     set encrypted_password = null,
         phone = null,
         phone_confirmed_at = null,
         phone_change = '',
         phone_change_token = '',
         email_change = '',
         email_change_token_new = '',
         email_change_token_current = '',
         email_change_confirm_status = 0,
         recovery_token = '',
         reauthentication_token = ''
   where id = p_account;
  perform private.claim_event_registrations_for(p_account);
end;
$$;
revoke all on function private.take_back_by_email(uuid, uuid) from public, anon, authenticated;

create or replace function private.provider_proves_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  address text;
begin
  if new.provider in ('google', 'apple') and private.email_unproven(new.user_id) then
    -- The account, then its note: the order change_unproven_email takes.
    select lower(u.email::text) into address
      from auth.users u where u.id = new.user_id for update;
    if address = lower(new.identity_data ->> 'email') and private.hold_unproven(new.user_id) then
      perform private.take_back_by_email(new.user_id, new.id);
    end if;
  end if;
  return new;
end;
$$;

-- Auth empties recovery_token for other reasons too: a password changed or
-- every token cancelled (recovery_sent_at goes with it), an address changed.
-- Only a link used empties it alone.
create or replace function private.reset_link_proves_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.recovery_sent_at is distinct from old.recovery_sent_at
     or new.encrypted_password is distinct from old.encrypted_password
     or new.email is distinct from old.email then
    return new;
  end if;
  -- A hand-off's own token says nothing about the address.
  delete from private.home_screen_sign_ins h
   where h.account = new.id and h.token_hash = old.recovery_token;
  if found then
    return new;
  end if;
  -- The link's own session is made after this, so it stays.
  if private.hold_unproven(new.id) then
    perform private.take_back_by_email(new.id, null);
  end if;
  return new;
end;
$$;

-- The first token made after a hand-off is noted (within the same request of
-- home-screen-handoff or claim-number) is that hand-off's.
create function private.note_hand_off_token()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.home_screen_sign_ins h
     set token_hash = new.recovery_token
   where h.account = new.id
     and h.token_hash is null
     and h.at > now() - interval '1 minute';
  return new;
end;
$$;
revoke all on function private.note_hand_off_token() from public, anon, authenticated;

create trigger note_hand_off_token
  after update of recovery_token on auth.users
  for each row
  when (coalesce(new.recovery_token, '') <> '' and new.recovery_token is distinct from old.recovery_token)
  execute function private.note_hand_off_token();

create or replace function private.note_home_screen_sign_in(account uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into private.home_screen_sign_ins (account) values (account)
  on conflict (account) do update set at = now(), token_hash = null;
$$;

-- Auth sets phone_confirmed_at each time a texted code is right.
create function private.texted_code_proves_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.texted_joins where account = new.id;
  if found then
    perform private.end_ways_in(new.id);
    update auth.users set encrypted_password = null where id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function private.texted_code_proves_number() from public, anon, authenticated;

create trigger texted_code_proves_number
  after update of phone_confirmed_at on auth.users
  for each row
  when (old.phone_confirmed_at is not null
        and new.phone_confirmed_at is distinct from old.phone_confirmed_at
        and new.phone is not distinct from old.phone)
  execute function private.texted_code_proves_number();

-- ------------------------------------------------------ changed where they are --
create function pg_temp.reword(fn regprocedure, was text, now_is text)
returns void
language plpgsql
as $$
declare
  body text := pg_get_functiondef(fn);
  found integer := (length(body) - length(replace(body, was, ''))) / length(was);
begin
  if found <> 1 then
    raise exception '% has % of "%", not 1', fn, found, was;
  end if;
  execute replace(body, was, now_is);
end;
$$;

-- A code is its session's.
select pg_temp.reword(fn::regprocedure, was, now_is)
  from (values
    ('public.issue_home_screen_handoff()',
     '(code_hash, user_id, expires_at)', '(code_hash, user_id, expires_at, session_id)'),
    ('public.issue_home_screen_handoff()',
     $w$interval '30 minutes');$w$, $w$interval '30 minutes', (auth.jwt() ->> 'session_id')::uuid);$w$),
    ('public.issue_app_handoff()',
     '(code_hash, user_id, expires_at)', '(code_hash, user_id, expires_at, session_id)'),
    ('public.issue_app_handoff()',
     $w$me, now() + interval '2 minutes');$w$,
     $w$me, now() + interval '2 minutes', (auth.jwt() ->> 'session_id')::uuid);$w$),
    ('public.issue_app_handoff_for(text)',
     '(code_hash, user_id, expires_at, challenge)', '(code_hash, user_id, expires_at, challenge, session_id)'),
    ('public.issue_app_handoff_for(text)',
     $w$interval '2 minutes', pairing);$w$,
     $w$interval '2 minutes', pairing, (auth.jwt() ->> 'session_id')::uuid);$w$),
    ('public.pair_home_screen_app(text)',
     '(pairing_hash, user_id, expires_at)', '(pairing_hash, user_id, expires_at, session_id)'),
    ('public.pair_home_screen_app(text)',
     $w$interval '10 minutes')$w$, $w$interval '10 minutes', (auth.jwt() ->> 'session_id')::uuid)$w$),
    ('public.redeem_home_screen_handoff(text)', 'who uuid;', E'who uuid;\n  made_by uuid;'),
    ('public.redeem_home_screen_handoff(text)',
     'returning user_id into who;', 'returning user_id, session_id into who, made_by;'),
    ('public.redeem_app_handoff(text, text)', 'who uuid;', E'who uuid;\n  made_by uuid;'),
    ('public.redeem_app_handoff(text, text)',
     'returning user_id, challenge into who, bound;',
     'returning user_id, challenge, session_id into who, bound, made_by;'),
    ('public.redeem_home_screen_pairing(text)', 'who uuid;', E'who uuid;\n  made_by uuid;'),
    ('public.redeem_home_screen_pairing(text)',
     'returning user_id into who;', 'returning user_id, session_id into who, made_by;')
  ) as w(fn, was, now_is);
select pg_temp.reword(fn::regprocedure,
  'if who is null then',
  $w$if who is null or not exists (
    select 1 from auth.sessions s where s.id = made_by and s.user_id = who
  ) then$w$)
  from unnest(array['public.redeem_home_screen_handoff(text)',
                    'public.redeem_app_handoff(text, text)',
                    'public.redeem_home_screen_pairing(text)']) fn;

-- Proving an address and changing it take turns.
select pg_temp.reword(fn::regprocedure,
  'not private.email_unproven(p_account)', 'not private.hold_unproven(p_account)')
  from unnest(array['public.prove_email_by_link(uuid, text)',
                    'public.start_email_proof(uuid, text, boolean)']) fn;
select pg_temp.reword('public.finish_email_proof(uuid, text)',
$w$begin
  select * into proof$w$, $w$begin
  if not private.hold_unproven(p_account) then
    return false;
  end if;
  select * into proof$w$);
select pg_temp.reword('public.change_unproven_email(uuid, text)',
$w$  if p_account is null or not private.email_unproven(p_account) then$w$,
$w$  -- The account, then its note: the order Auth's own changes take them in.
  perform 1 from auth.users u where u.id = p_account for update;
  if p_account is null or not private.hold_unproven(p_account) then$w$);
-- And no link sent to the address before works after.
select pg_temp.reword('public.change_unproven_email(uuid, text)',
$w$     set email = address, updated_at = now()$w$,
$w$     set email = address, updated_at = now(), recovery_token = '',
         email_change = '', email_change_token_new = '',
         email_change_token_current = '', email_change_confirm_status = 0$w$);
select pg_temp.reword('public.change_unproven_email(uuid, text)',
$w$  delete from private.email_proofs where account = p_account;$w$,
$w$  delete from private.email_proofs where account = p_account;
  delete from auth.one_time_tokens
   where user_id = p_account
     and token_type::text in ('recovery_token', 'email_change_token_new', 'email_change_token_current');$w$);

-- claim-number signs in with a token too, which the texted code earned, not the
-- address.
select pg_temp.reword('public.claim_number_given_before_codes(text)',
$w$  member_id := v_member;$w$, $w$  perform private.note_home_screen_sign_in(v_member);
  member_id := v_member;$w$);

-- A session that has ended signs up no phone and deletes no account in the
-- hour its last token still reads as signed in.
select pg_temp.reword('public.delete_my_account()',
  'if me is null then', 'if me is null or not private.my_session_is_live() then');
select pg_temp.reword('public.push_subscribe(text, text, text, text)',
$w$begin
  if not public.is_active_member() then$w$, $w$begin
  if not private.my_session_is_live() then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if not public.is_active_member() then$w$);
select pg_temp.reword('public.push_subscribe_app(text, text, text)',
$w$begin
  if not public.is_active_member() then$w$, $w$begin
  if not private.my_session_is_live() then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if not public.is_active_member() then$w$);
select pg_temp.reword('public.push_subscribe_fcm(text, uuid, text)',
$w$begin
  if public.is_active_member() is not true then$w$, $w$begin
  if not private.my_session_is_live() then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if public.is_active_member() is not true then$w$);
