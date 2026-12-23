-- Undo 20261222110000_an_account_taken_back_is_only_its_owners.sql: the
-- functions as they were, and what it added gone. Deploy the earlier
-- invite-signup first: the later one takes a texted join away again when
-- note_texted_join is not there.

drop trigger if exists note_hand_off_token on auth.users;
drop trigger if exists texted_code_proves_number on auth.users;

CREATE OR REPLACE FUNCTION private.provider_proves_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.provider in ('google', 'apple')
     and private.email_unproven(new.user_id)
     and lower(new.identity_data ->> 'email') = (
       select lower(u.email::text) from auth.users u where u.id = new.user_id
     ) then
    delete from private.unproven_emails where account = new.user_id;
    delete from private.email_proofs where account = new.user_id;
    update auth.users set encrypted_password = null where id = new.user_id;
    delete from auth.sessions where user_id = new.user_id;
    perform private.claim_event_registrations_for(new.user_id);
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.reset_link_proves_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if private.email_unproven(new.id) and not exists (
    select 1 from private.home_screen_sign_ins h
     where h.account = new.id and h.at > now() - interval '1 day'
  ) then
    delete from private.unproven_emails where account = new.id;
    delete from private.email_proofs where account = new.id;
    -- The link's own session is made after this, so it stays.
    delete from auth.sessions where user_id = new.id;
    perform private.claim_event_registrations_for(new.id);
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.note_home_screen_sign_in(account uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into private.home_screen_sign_ins (account) values (account)
  on conflict (account) do update set at = now();
$function$
;

CREATE OR REPLACE FUNCTION public.issue_home_screen_handoff()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := auth.uid();
  code text;
begin
  if me is null or not private.my_session_is_live() then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;

  delete from public.home_screen_handoffs where user_id = me or expires_at <= now();

  -- 32 random bytes, base64url without padding: 43 characters.
  code := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
  insert into public.home_screen_handoffs (code_hash, user_id, expires_at)
  values (encode(extensions.digest(code, 'sha256'), 'hex'), me, now() + interval '30 minutes');
  return code;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.issue_app_handoff()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := auth.uid();
  code text;
begin
  -- Only for a session still signed in, as issue_home_screen_handoff since
  -- 20261018040000: a stolen access token must not become a lasting sign-in.
  if me is null or not private.my_session_is_live() then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;

  delete from public.home_screen_handoffs
   where expires_at <= now()
      or (user_id = me and expires_at <= now() + interval '2 minutes');

  -- 32 random bytes, base64url without padding: 43 characters, as the
  -- function's handler.ts expects.
  code := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
  insert into public.home_screen_handoffs (code_hash, user_id, expires_at)
  values (encode(extensions.digest(code, 'sha256'), 'hex'), me, now() + interval '2 minutes');
  return code;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.issue_app_handoff_for(pairing text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := auth.uid();
  code text;
begin
  if me is null or not private.my_session_is_live() then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if coalesce(pairing, '') !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  -- As issue_app_handoff: the member's thirty-minute Home Screen code stays.
  delete from public.home_screen_handoffs
   where expires_at <= now() or (user_id = me and expires_at <= now() + interval '2 minutes');
  code := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
  insert into public.home_screen_handoffs (code_hash, user_id, expires_at, challenge)
  values (encode(extensions.digest(code, 'sha256'), 'hex'), me, now() + interval '2 minutes', pairing);
  return code;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.pair_home_screen_app(pairing text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := auth.uid();
begin
  if me is null or not private.my_session_is_live() then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if coalesce(pairing, '') !~ '^[0-9a-f]{64}$' then
    return false;
  end if;

  delete from public.home_screen_pairings where user_id = me or expires_at <= now();

  insert into public.home_screen_pairings (pairing_hash, user_id, expires_at)
  values (pairing, me, now() + interval '10 minutes')
  on conflict (pairing_hash) do nothing;
  return found;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.redeem_home_screen_handoff(code text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  who uuid;
begin
  if coalesce(btrim(code), '') = '' then
    return null;
  end if;

  delete from public.home_screen_handoffs
   where code_hash = encode(extensions.digest(btrim(code), 'sha256'), 'hex')
     and expires_at > now()
     and challenge is null
  returning user_id into who;

  if who is null then
    return null;
  end if;
  perform private.note_home_screen_sign_in(who);
  return private.confirmed_email(who);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.redeem_app_handoff(code text, verifier text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  who uuid;
  bound text;
begin
  if coalesce(btrim(code), '') = '' then
    return null;
  end if;

  delete from public.home_screen_handoffs
   where code_hash = encode(extensions.digest(btrim(code), 'sha256'), 'hex')
     and expires_at > now()
  returning user_id, challenge into who, bound;

  if who is null then
    return null;
  end if;
  if bound is not null
     and bound is distinct from encode(extensions.digest(btrim(coalesce(verifier, '')), 'sha256'), 'hex') then
    return null;
  end if;
  perform private.note_home_screen_sign_in(who);
  return private.confirmed_email(who);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.redeem_home_screen_pairing(secret text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  who uuid;
begin
  if coalesce(btrim(secret), '') = '' then
    return null;
  end if;

  delete from public.home_screen_pairings
   where pairing_hash = encode(extensions.digest(btrim(secret), 'sha256'), 'hex')
     and expires_at > now()
  returning user_id into who;

  if who is null then
    return null;
  end if;
  perform private.note_home_screen_sign_in(who);
  return private.confirmed_email(who);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.prove_email_by_link(p_account uuid, p_token text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  proof private.email_proofs%rowtype;
begin
  if p_account is null or coalesce(btrim(p_token), '') !~ '^[0-9a-f]{32,128}$' then
    return 'gone';
  end if;
  if not private.email_unproven(p_account) then
    return 'done';
  end if;
  select * into proof from private.email_proofs where account = p_account for update;
  if not found or not proof.by_link or proof.expires_at < now() or proof.tries >= 5 then
    return 'gone';
  end if;
  if proof.code_hash is distinct from private.email_link_hash(p_account, p_token) then
    update private.email_proofs set tries = tries + 1 where account = p_account;
    return 'gone';
  end if;
  delete from private.email_proofs where account = p_account;
  delete from private.unproven_emails where account = p_account;
  perform private.claim_event_registrations_for(p_account);
  return 'proved';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.start_email_proof(p_account uuid, p_code_hash text, p_link boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  address text;
  mine private.email_proofs%rowtype;
  declined text;
begin
  delete from private.email_proofs where expires_at < now() - interval '1 day';
  if p_account is null or coalesce(p_code_hash, '') = '' or not private.email_unproven(p_account) then
    return null;
  end if;
  select lower(u.email::text) into address from auth.users u where u.id = p_account;
  if address is null or public.is_blocked_email(address) then
    return null;
  end if;
  select lower(p.declined_address) into declined from private.unproven_emails p where p.account = p_account;
  if declined is not null and declined = address then
    return null;
  end if;

  select * into mine from private.email_proofs where account = p_account for update;
  if found then
    if mine.sent_at > now() - interval '1 minute' then
      return null;
    end if;
    if mine.window_started_at > now() - interval '1 hour' and mine.sends >= 5 then
      return null;
    end if;
  end if;

  insert into private.email_proofs (account, code_hash, expires_at, by_link)
  values (
    p_account,
    p_code_hash,
    now() + case when coalesce(p_link, false) then interval '1 hour' else interval '10 minutes' end,
    coalesce(p_link, false)
  )
  on conflict (account) do update
    set code_hash = excluded.code_hash,
        expires_at = excluded.expires_at,
        by_link = excluded.by_link,
        tries = 0,
        sent_at = now(),
        sends = case
          when private.email_proofs.window_started_at > now() - interval '1 hour'
            then private.email_proofs.sends + 1
          else 1
        end,
        window_started_at = case
          when private.email_proofs.window_started_at > now() - interval '1 hour'
            then private.email_proofs.window_started_at
          else now()
        end;
  return address;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.start_email_proof(p_account uuid, p_code_hash text)
 RETURNS text
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.start_email_proof(p_account, p_code_hash, false);
$function$
;

CREATE OR REPLACE FUNCTION public.finish_email_proof(p_account uuid, p_code_hash text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  proof private.email_proofs%rowtype;
begin
  select * into proof from private.email_proofs where account = p_account for update;
  if not found or proof.expires_at < now() or proof.tries >= 5 then
    return false;
  end if;
  if proof.code_hash is distinct from p_code_hash then
    update private.email_proofs set tries = tries + 1 where account = p_account;
    return false;
  end if;
  delete from private.email_proofs where account = p_account;
  delete from private.unproven_emails where account = p_account;
  -- What waited for the proof.
  perform private.claim_event_registrations_for(p_account);
  return true;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.change_unproven_email(p_account uuid, p_address text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  address text := lower(btrim(coalesce(p_address, '')));
  current_address text;
begin
  if p_account is null or not private.email_unproven(p_account) then
    return 'unproven';
  end if;
  if address !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(address) > 254 then
    return 'bad';
  end if;
  select lower(u.email::text) into current_address from auth.users u where u.id = p_account for update;
  if current_address = address then
    return 'same';
  end if;
  if public.is_blocked_email(address) then
    return 'blocked';
  end if;
  if exists (select 1 from auth.users u where lower(u.email::text) = address and u.id <> p_account) then
    return 'taken';
  end if;

  update auth.users
     set email = address, updated_at = now()
   where id = p_account;
  update auth.identities
     set identity_data = jsonb_set(identity_data, '{email}', to_jsonb(address)), updated_at = now()
   where user_id = p_account and provider = 'email';
  -- A fresh start: a link to the old address no longer works.
  delete from private.email_proofs where account = p_account;
  return 'changed';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.claim_number_given_before_codes(p_phone text)
 RETURNS TABLE(member_id uuid, email text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_member uuid;
  v_email text;
begin
  if p_phone is null or p_phone !~ '^1[0-9]{10}$' then
    return;
  end if;
  if exists (select 1 from auth.users o where o.phone = p_phone) then
    return;
  end if;
  if (select count(*) from public.members x
      where regexp_replace(coalesce(x.phone, ''), '\D', '', 'g') = p_phone) <> 1 then
    return;
  end if;
  if (select count(*) from private.numbers_given_before_codes y where y.phone = p_phone) <> 1 then
    return;
  end if;

  select g.member_id, u.email
  into v_member, v_email
  from private.numbers_given_before_codes g
  join public.members m on m.id = g.member_id and m.status = 'active'
  join auth.users u on u.id = g.member_id
  where g.phone = p_phone
    and g.claimed_at is null
    and regexp_replace(coalesce(m.phone, ''), '\D', '', 'g') = p_phone
    and coalesce(u.phone, '') = ''
    and u.email is not null
    and u.email_confirmed_at is not null
    and u.deleted_at is null
    and not coalesce(u.is_anonymous, false)
    and (u.banned_until is null or u.banned_until < now())
  for update of g, u;

  if v_member is null then
    return;
  end if;

  update private.numbers_given_before_codes set claimed_at = now()
  where numbers_given_before_codes.member_id = v_member;

  update auth.users
  set phone = p_phone, phone_confirmed_at = now(), updated_at = now()
  where id = v_member;

  insert into auth.identities
    (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (
    v_member::text,
    v_member,
    jsonb_build_object(
      'sub', v_member::text,
      'phone', p_phone,
      'email_verified', false,
      'phone_verified', true
    ),
    'phone',
    now(),
    now(),
    now()
  )
  on conflict (provider_id, provider) do update
    set identity_data = excluded.identity_data, updated_at = now();

  member_id := v_member;
  email := v_email;
  return next;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.delete_my_account()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := auth.uid();
  my_email text;
  my_phone text;
  me_admin boolean;
begin
  if me is null then
    raise exception 'You are not signed in.';
  end if;

  select m.is_admin into me_admin from public.members m where m.id = me;
  if me_admin then
    raise exception 'An administrator''s account cannot be deleted from the app. Ask another administrator.';
  end if;

  -- Only addresses and numbers Auth has verified free an invite. members.phone
  -- is typed by the member and could name somebody else's.
  my_email := private.confirmed_email(me);
  my_phone := public.normalize_phone(auth.jwt() ->> 'phone');

  update public.invites
     set status = 'revoked', revoked_at = now()
   where invited_by_member_id = me
     and status = 'pending';

  delete from public.members where id = me;

  delete from public.invites
   where claimed_by = me
      or (my_email is not null and lower(email::text) = my_email)
      or (my_phone <> '' and phone = my_phone);

  perform private.forget_sign_in_log(me);
  delete from auth.users where id = me;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.push_subscribe(sub_endpoint text, sub_p256dh text, sub_auth text, sub_user_agent text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_active_member() then
    raise exception 'Notifications cannot be turned on while your membership is paused.';
  end if;

  if sub_endpoint is null
     or sub_endpoint !~ '^https://([a-z0-9-]+\.)*(push\.apple\.com|fcm\.googleapis\.com|google\.com|push\.services\.mozilla\.com|notify\.windows\.com)/' then
    raise exception 'This browser cannot receive the club''s notifications. Add the club to your Home Screen and try from there.';
  end if;

  -- Whoever held this device before, it is the caller's now. See the header.
  delete from public.push_subscriptions where endpoint = sub_endpoint;

  insert into public.push_subscriptions (endpoint, member_id, p256dh, auth, user_agent)
  values (sub_endpoint, auth.uid(), sub_p256dh, sub_auth, left(sub_user_agent, 512));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.push_subscribe_app(app_token text, app_environment text, app_user_agent text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  app_endpoint text;
begin
  if not public.is_active_member() then
    raise exception 'Notifications cannot be turned on while your membership is paused.';
  end if;

  if app_environment is null or app_environment not in ('production', 'sandbox')
     or app_token is null or lower(app_token) !~ '^[0-9a-f]{64,200}$' then
    raise exception 'This iPhone sent a token the club could not use.';
  end if;

  app_endpoint := 'apns:' || app_environment || ':' || lower(app_token);

  -- Whoever held this iPhone before, it is the caller's now.
  delete from public.push_subscriptions s where s.endpoint = app_endpoint;

  insert into public.push_subscriptions (endpoint, member_id, p256dh, auth, user_agent, created_at)
  values (app_endpoint, auth.uid(), null, null, left(app_user_agent, 512), clock_timestamp());

  delete from public.push_subscriptions s
   where s.member_id = auth.uid()
     and s.endpoint like 'apns:%'
     and s.endpoint not in (
       select k.endpoint from public.push_subscriptions k
        where k.member_id = auth.uid() and k.endpoint like 'apns:%'
        order by k.created_at desc, k.endpoint
        limit 10
     );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.push_subscribe_fcm(app_token text, app_installation uuid, app_user_agent text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_endpoint text;
  member uuid := auth.uid();
begin
  if public.is_active_member() is not true then
    raise exception 'Notifications cannot be turned on while your membership is paused.';
  end if;
  if app_installation is null or app_token is null or length(app_token) > 1020
     or app_token !~ '^[A-Za-z0-9_:-]+$' then
    raise exception 'This phone sent a token the club could not use.';
  end if;

  v_endpoint := 'fcm:' || app_token;
  -- Serialize token rotation and account changes on this installation.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(app_installation::text, 0));
  delete from public.push_subscriptions where fcm_installation = app_installation and endpoint <> v_endpoint;

  insert into public.push_subscriptions (endpoint, member_id, fcm_installation, user_agent, created_at)
  values (v_endpoint, member, app_installation, left(app_user_agent, 512), clock_timestamp())
  on conflict (endpoint) do update set
    member_id = excluded.member_id,
    fcm_installation = excluded.fcm_installation,
    user_agent = excluded.user_agent,
    created_at = excluded.created_at;

  delete from public.push_subscriptions s
   where s.member_id = member and s.fcm_installation is not null
     and s.endpoint not in (
       select k.endpoint from public.push_subscriptions k
        where k.member_id = member and k.fcm_installation is not null
        order by k.created_at desc, k.endpoint
        limit 10
     );
end;
$function$
;

drop function if exists private.note_hand_off_token();
drop function if exists private.texted_code_proves_number();
drop function if exists private.take_back_by_email(uuid, uuid);
drop function if exists private.end_ways_in(uuid);
drop function if exists private.hold_unproven(uuid);
drop function if exists public.note_texted_join(uuid);
drop table if exists private.texted_joins;
alter table private.home_screen_sign_ins drop column if exists token_hash;
alter table public.home_screen_handoffs drop column if exists session_id;
alter table public.home_screen_pairings drop column if exists session_id;
