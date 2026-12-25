-- Undo 20261225050000_a_hand_offs_token_is_named_by_its_server.sql: the
-- functions as 20261222110000 left them, under the names the earlier
-- home-screen-handoff and claim-number call. Deploy those two again with it, in
-- either order: until both are done hand-offs are refused, and nothing else is.

set local lock_timeout = '2s';
lock table private.home_screen_sign_ins in access exclusive mode;

drop function public.start_home_screen_handoff(text);
drop function public.start_app_handoff(text, text);
drop function public.start_home_screen_pairing(text);
drop function public.name_hand_off_token(text, text);
alter function public.claim_number_for_sign_in(text) rename to claim_number_given_before_codes;

-- One row an account again: its last token named.
delete from private.home_screen_sign_ins h
 where h.token_hash is null or h.over_at is not null
    or exists (select 1 from private.home_screen_sign_ins o
                where o.account = h.account and o.token_hash is not null and o.over_at is null
                  and (o.at, o.ctid) > (h.at, h.ctid));
drop index private.home_screen_sign_ins_account_idx;
alter table private.home_screen_sign_ins
  drop column hand_off,
  drop column session_id,
  drop column over_at,
  add constraint home_screen_sign_ins_pkey primary key (account);
comment on table private.home_screen_sign_ins is
  'The last Home Screen hand-off per account, so its token is not read as a reset link (20261104120000).';
comment on column private.home_screen_sign_ins.token_hash is null;

CREATE OR REPLACE FUNCTION private.note_home_screen_sign_in(account uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into private.home_screen_sign_ins (account) values (account)
  on conflict (account) do update set at = now(), token_hash = null;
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
  made_by uuid;
begin
  if coalesce(btrim(code), '') = '' then
    return null;
  end if;

  delete from public.home_screen_handoffs
   where code_hash = encode(extensions.digest(btrim(code), 'sha256'), 'hex')
     and expires_at > now()
     and challenge is null
  returning user_id, session_id into who, made_by;

  if who is null or not exists (
    select 1 from auth.sessions s where s.id = made_by and s.user_id = who
  ) then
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
  made_by uuid;
  bound text;
begin
  if coalesce(btrim(code), '') = '' then
    return null;
  end if;

  delete from public.home_screen_handoffs
   where code_hash = encode(extensions.digest(btrim(code), 'sha256'), 'hex')
     and expires_at > now()
  returning user_id, challenge, session_id into who, bound, made_by;

  if who is null or not exists (
    select 1 from auth.sessions s where s.id = made_by and s.user_id = who
  ) then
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
  made_by uuid;
begin
  if coalesce(btrim(secret), '') = '' then
    return null;
  end if;

  delete from public.home_screen_pairings
   where pairing_hash = encode(extensions.digest(btrim(secret), 'sha256'), 'hex')
     and expires_at > now()
  returning user_id, session_id into who, made_by;

  if who is null or not exists (
    select 1 from auth.sessions s where s.id = made_by and s.user_id = who
  ) then
    return null;
  end if;
  perform private.note_home_screen_sign_in(who);
  return private.confirmed_email(who);
end;
$function$
;

revoke all on function private.note_home_screen_sign_in(uuid) from public, anon, authenticated;
revoke all on function public.redeem_home_screen_handoff(text) from public, anon, authenticated;
revoke all on function public.redeem_app_handoff(text, text) from public, anon, authenticated;
revoke all on function public.redeem_home_screen_pairing(text) from public, anon, authenticated;
grant execute on function public.redeem_home_screen_handoff(text) to service_role;
grant execute on function public.redeem_app_handoff(text, text) to service_role;
grant execute on function public.redeem_home_screen_pairing(text) to service_role;

CREATE OR REPLACE FUNCTION private.claim_event_registrations_for(member uuid)
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  address text := private.confirmed_email(member);
begin
  -- Registrations made with an address are theirs once it is (20261104110000).
  if address is null or private.email_unproven(member) or not exists (
    select 1 from public.members m where m.id = member and m.status = 'active'
  ) then
    return;
  end if;

  insert into public.event_rsvps (event_id, member_id, status)
  select r.event_id, member, r.status
    from public.event_registrations r
   where lower(r.email::text) = address and r.member_id is null
  on conflict (event_id, member_id) do nothing;

  -- An organizer ticked them as there before the address was theirs
  -- (20261113130000): the tick moves to their check-in, which is what the
  -- guest list reads once the registration is claimed.
  insert into public.event_check_ins (event_id, member_id, checked_in_at, checked_in_by)
  select r.event_id, member, r.checked_in_at, r.checked_in_by
    from public.event_registrations r
   where lower(r.email::text) = address and r.member_id is null
     and r.checked_in_at is not null
  on conflict (event_id, member_id) do nothing;

  -- And, as a check-in does, the host joined or asked; but only for a
  -- registration they made themselves, not one an organizer typed in.
  insert into public.organization_join_requests (organization_id, member_id)
  select distinct o.id, member
    from public.event_registrations r
    join public.events e on e.id = r.event_id
    join public.organizations o on o.id = e.organization_id
   where lower(r.email::text) = address and r.member_id is null
     and r.checked_in_at is not null and r.added_by is null
     and o.removed_at is null
     and o.joins_need_approval
     and not exists (
       select 1 from public.organization_members om
        where om.organization_id = o.id and om.member_id = member
     )
  on conflict do nothing;

  insert into public.organization_members (organization_id, member_id, joined_via, event_id)
  select distinct on (o.id) o.id, member, 'check_in', e.id
    from public.event_registrations r
    join public.events e on e.id = r.event_id
    join public.organizations o on o.id = e.organization_id
   where lower(r.email::text) = address and r.member_id is null
     and r.checked_in_at is not null and r.added_by is null
     and o.removed_at is null
     and not o.joins_need_approval
   order by o.id, r.checked_in_at
  on conflict do nothing;

  return query
    update public.event_registrations r set member_id = member, updated_at = now()
     where lower(r.email::text) = address and r.member_id is null
    returning r.event_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.end_ways_in(p_account uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from auth.sessions where user_id = p_account;
  delete from auth.webauthn_credentials where user_id = p_account;
  delete from auth.one_time_tokens where user_id = p_account;
  delete from public.home_screen_handoffs where user_id = p_account;
  delete from public.home_screen_pairings where user_id = p_account;
  delete from private.home_screen_sign_ins where account = p_account;
  delete from public.push_subscriptions where member_id = p_account;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.hold_unproven(p_account uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform 1 from private.unproven_emails u where u.account = p_account for update;
  return found;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.note_hand_off_token()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update private.home_screen_sign_ins h
     set token_hash = new.recovery_token
   where h.account = new.id
     and h.token_hash is null
     and h.at > now() - interval '1 minute';
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.provider_proves_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION private.reset_link_proves_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION private.take_back_by_email(p_account uuid, p_keep_identity uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION private.texted_code_proves_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from private.texted_joins where account = new.id;
  if found then
    perform private.end_ways_in(new.id);
    update auth.users set encrypted_password = null where id = new.id;
  end if;
  return new;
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
  -- The account, then its note: the order Auth's own changes take them in.
  perform 1 from auth.users u where u.id = p_account for update;
  if p_account is null or not private.hold_unproven(p_account) then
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
     set email = address, updated_at = now(), recovery_token = '',
         email_change = '', email_change_token_new = '',
         email_change_token_current = '', email_change_confirm_status = 0
   where id = p_account;
  update auth.identities
     set identity_data = jsonb_set(identity_data, '{email}', to_jsonb(address)), updated_at = now()
   where user_id = p_account and provider = 'email';
  -- A fresh start: a link to the old address no longer works.
  delete from private.email_proofs where account = p_account;
  delete from auth.one_time_tokens
   where user_id = p_account
     and token_type::text in ('recovery_token', 'email_change_token_new', 'email_change_token_current');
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

  perform private.note_home_screen_sign_in(v_member);
  member_id := v_member;
  email := v_email;
  return next;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.decline_email_proof(p_account uuid, p_token text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  proof private.email_proofs%rowtype;
  address text;
  who text;
begin
  if p_account is null or coalesce(btrim(p_token), '') !~ '^[0-9a-f]{32,128}$' then
    return false;
  end if;
  select * into proof from private.email_proofs where account = p_account for update;
  if not found or not proof.by_link or not private.email_unproven(p_account) then
    return false;
  end if;
  if proof.code_hash is distinct from private.email_link_hash(p_account, p_token) then
    update private.email_proofs set tries = tries + 1 where account = p_account;
    return false;
  end if;
  select lower(u.email::text) into address from auth.users u where u.id = p_account;
  delete from private.email_proofs where account = p_account;
  update private.unproven_emails
     set declined_address = address, declined_at = now()
   where account = p_account;

  -- For Admin › Errors. No address: the table is read on the admin site.
  select '@' || m.username::text into who from public.members m where m.id = p_account;
  insert into public.app_errors (kind, message, screen)
  values (
    'shown',
    'join: the owner of a new member''s email tapped This was not me'
      || coalesce(' (account ' || who || ')', ' (account ' || p_account::text || ')'),
    'join'
  );
  return true;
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
  if me is null or not private.my_session_is_live() then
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
  insert into public.home_screen_handoffs (code_hash, user_id, expires_at, session_id)
  values (encode(extensions.digest(code, 'sha256'), 'hex'), me, now() + interval '2 minutes', (auth.jwt() ->> 'session_id')::uuid);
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
  insert into public.home_screen_handoffs (code_hash, user_id, expires_at, challenge, session_id)
  values (encode(extensions.digest(code, 'sha256'), 'hex'), me, now() + interval '2 minutes', pairing, (auth.jwt() ->> 'session_id')::uuid);
  return code;
end;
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
  insert into public.home_screen_handoffs (code_hash, user_id, expires_at, session_id)
  values (encode(extensions.digest(code, 'sha256'), 'hex'), me, now() + interval '30 minutes', (auth.jwt() ->> 'session_id')::uuid);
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

  insert into public.home_screen_pairings (pairing_hash, user_id, expires_at, session_id)
  values (pairing, me, now() + interval '10 minutes', (auth.jwt() ->> 'session_id')::uuid)
  on conflict (pairing_hash) do nothing;
  return found;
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
  if not private.my_session_is_live() then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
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
  if not private.my_session_is_live() then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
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
  if not private.my_session_is_live() then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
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

drop function private.token_is_over(uuid, text, text);
drop function private.end_links(uuid);
drop function private.start_hand_off(text, uuid, uuid);
drop function private.hand_off_key(text);
drop function private.hold_session(uuid, uuid);
drop function private.event_was_cancelled(uuid);
