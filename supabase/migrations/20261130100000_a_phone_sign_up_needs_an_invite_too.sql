-- ============================================================================
-- Signing in and joining by a texted code: a confirmed phone counts as an address
-- ============================================================================
-- The owner, 2026-11-30: "Text me a code" comes back as a way in, the codes
-- sent by Twilio Verify (Supabase Auth's Phone provider). The app's button is
-- behind VITE_PHONE_SIGN_IN; this migration changes nothing while the Phone
-- provider is off, as Auth then makes no phone accounts.
--
-- The rules are the email ones, keyed on the number Auth has confirmed:
--   * the sign-up hook lets a phone sign-up in with a pending invite for that
--     number, a live invite token or a code that admits (carried in
--     signInWithOtp's data, as an email sign-up carries them), or while
--     joining is open; never a blocked number, and only a US number (+1 and
--     ten digits), so the club pays for no texts abroad;
--   * i_am_invited, claim_invite and the members insert trigger treat a
--     confirmed phone as they treat a confirmed email; a blocked number is
--     refused as a blocked address is.
-- A phone used to sign in is never consent to texts: nothing here touches
-- public.sms_consents (20261129100000).
--
-- Expand only: no column changes; the iPhone app calls none of these directly.
-- ============================================================================

-- The US number Auth has confirmed for an account (1 and ten digits, no plus),
-- or null. Auth keeps E.164 digits, read as they are: normalize_phone would
-- take a foreign number of ten digits for a US one. members.phone is typed by
-- the member and proves nothing.
create or replace function private.confirmed_phone(account uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select u.phone
    from auth.users u
   where u.id = account
     and u.phone ~ '^1[0-9]{10}$'
     and u.phone_confirmed_at is not null;
$$;

revoke all on function private.confirmed_phone(uuid) from public, anon, authenticated;

-- As 20261116200000, with a phone sign-up let in on the same terms.
create or replace function public.signup_needs_an_invite(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  provider text := coalesce(event -> 'user' -> 'app_metadata' ->> 'provider', '');
  address text := public.normalize_email(event -> 'user' ->> 'email');
  -- As Auth keeps it: E.164 digits. Not normalize_phone, as in confirmed_phone.
  number text := regexp_replace(coalesce(event -> 'user' ->> 'phone', ''), '\D', '', 'g');
  token text := btrim(coalesce(event -> 'user' -> 'user_metadata' ->> 'invite_token', ''));
  scanned text := btrim(coalesce(event -> 'user' -> 'user_metadata' ->> 'qr_code', ''));
  ticket boolean;
begin
  if provider in ('google', 'apple') then
    return '{}'::jsonb;
  end if;

  -- What lets in either kind: a live token, a code that admits, open joining.
  ticket :=
    public.joining_is_open()
    or (
      token <> ''
      and exists (
        select 1 from public.invites i
         where i.token_hash = encode(extensions.digest(token, 'sha256'), 'hex')
           and i.status = 'pending'
           and i.claimed_by is null
      )
    )
    or (
      scanned <> ''
      and exists (
        select 1 from public.qr_codes q
         where q.id = private.live_qr_code(scanned)
           and private.qr_code_lets_in(q)
      )
    );

  if provider = 'email'
     and address is not null
     and not public.is_blocked_email(address)
     and (
       ticket
       or exists (
         select 1 from public.invites i
          where i.status = 'pending'
            and lower(i.email::text) = address
       )
     ) then
    return '{}'::jsonb;
  end if;

  if provider = 'phone'
     and number ~ '^1[0-9]{10}$'
     and not public.is_blocked(number)
     and (
       ticket
       or exists (
         select 1 from public.invites i
          where i.status = 'pending'
            and i.phone = number
       )
     ) then
    return '{}'::jsonb;
  end if;

  -- Anything else is refused, open or not: anonymous, provider-less, a phone
  -- sign-up with no number or one outside the US.
  return jsonb_build_object(
    'error',
    jsonb_build_object(
      'http_code', 403,
      'message',
      case when provider = 'phone'
           then 'This number is not on the invite list.'
           else 'This email is not on the invite list.' end
    )
  );
end;
$$;

comment on function public.signup_needs_an_invite(jsonb) is
  'Before User Created hook: an email or US phone sign-up needs a pending invite for its address or number, a live invite token, or a live code that admits, unless joining is open; never a blocked address or number. A registration for an event never counts. See 20261012040000, 20261014000000, 20261022230000, 20261101100000, 20261102020000, 20261116200000 and 20261130100000.';

revoke execute on function public.signup_needs_an_invite(jsonb) from public, anon, authenticated;
grant execute on function public.signup_needs_an_invite(jsonb) to supabase_auth_admin;

-- As 20261028960000, with a confirmed phone counted as a confirmed email.
create or replace function public.i_am_invited()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from (
        select auth.uid() as id,
               private.confirmed_email(auth.uid()) as email,
               private.confirmed_phone(auth.uid()) as phone
      ) me
     where me.id is not null
       and not (me.email is not null and public.is_blocked_email(me.email))
       and not (me.phone is not null and public.is_blocked(me.phone))
       and (
         (public.joining_is_open() and (me.email is not null or me.phone is not null))
         or ((me.email is not null or me.phone is not null) and private.qr_code_admits(me.id))
         or exists (
           select 1 from public.invites i
            where (
                    i.status = 'pending'
                    and (
                      i.claimed_by = me.id
                      or (me.email is not null and lower(i.email::text) = me.email)
                      or (me.phone is not null and i.phone = me.phone)
                    )
                  )
               -- Consumed counts only for the account it was consumed by.
               or (i.status = 'consumed' and i.claimed_by = me.id)
         )
       )
  );
$$;

comment on function public.i_am_invited() is
  'True when the caller has a CONFIRMED address or number and joining is open or a live code admits them, or a pending invite is claimed by the caller or names that address or number, or the caller is who consumed an invite; never when the address or number is blocked. A registration for an event never counts (20261022230000). See 20261130100000. Answers only about the caller.';

revoke all on function public.i_am_invited() from public, anon;
grant execute on function public.i_am_invited() to authenticated;

-- As 20261012000000, refusing a blocked number as it refuses a blocked address.
create or replace function public.claim_invite(token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  hashed text;
begin
  -- Every refusal is the same `false`: an unknown, used, revoked or someone
  -- else's token must not be told apart.
  if me is null or coalesce(btrim(token), '') = '' then
    return false;
  end if;
  if exists (select 1 from public.members where id = me) then
    return false;
  end if;
  if public.is_blocked_email(private.confirmed_email(me)) then
    return false;
  end if;
  if public.is_blocked(coalesce(private.confirmed_phone(me), '')) then
    return false;
  end if;

  hashed := encode(extensions.digest(btrim(token), 'sha256'), 'hex');

  update public.invites
     set claimed_by = me,
         claimed_at = coalesce(claimed_at, now())
   where token_hash = hashed
     and status = 'pending'
     and (claimed_by is null or claimed_by = me);

  return found;
end;
$$;

-- As 20261028960000, matching a pending invite by confirmed number too, and
-- recording a phone account that joined while open or by a code under its number.
create or replace function public.consume_invite_for_new_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  matched_id uuid;
  account_email text := private.confirmed_email(new.id);
  account_phone text := private.confirmed_phone(new.id);
  from_code uuid;
  from_admin uuid;
begin
  select i.id into matched_id
    from public.invites i
   where i.status = 'pending'
     and (
       i.claimed_by = new.id
       or (account_email is not null and lower(i.email::text) = account_email)
       or (account_phone is not null and i.phone = account_phone)
     )
   order by coalesce(i.claimed_by = new.id, false) desc, i.created_at
   limit 1
     for update;

  if matched_id is not null then
    -- Whoever joins on it is who it was used by, whoever claimed it first.
    update public.invites
       set status = 'consumed',
           consumed_at = now(),
           claimed_by = new.id,
           claimed_at = coalesce(claimed_at, now())
     where id = matched_id;
  elsif new.invite_id is null
        and auth.uid() = new.id
        and (account_email is not null or account_phone is not null)
        and not (account_email is not null and public.is_blocked_email(account_email))
        and not (account_phone is not null and public.is_blocked(account_phone))
        and (public.joining_is_open() or private.qr_code_admits(new.id)) then
    -- Credit for the code they came from, if its maker still stands. Turned
    -- off since the claim still counts: it was live then.
    select q.id, q.admin_id into from_code, from_admin
      from public.qr_code_claims c
      join public.qr_codes q on q.id = c.qr_code_id
     where c.account = new.id
       and private.qr_code_maker_stands(q);

    if account_email is not null then
      insert into public.invites (
        email, status, consumed_at, claimed_by, claimed_at, joined_while_open,
        invited_by_member_id, qr_code_id
      )
      values (account_email, 'consumed', now(), new.id, now(), public.joining_is_open(),
              from_admin, from_code)
      on conflict (email) where status in ('pending', 'consumed') and email is not null
      do nothing
      returning id into matched_id;
    else
      insert into public.invites (
        phone_raw, status, consumed_at, claimed_by, claimed_at, joined_while_open,
        invited_by_member_id, qr_code_id
      )
      values (account_phone, 'consumed', now(), new.id, now(), public.joining_is_open(),
              from_admin, from_code)
      on conflict (phone) where status in ('pending', 'consumed')
      do nothing
      returning id into matched_id;
    end if;
  end if;

  new.invite_id := coalesce(new.invite_id, matched_id);

  -- An instruction to this trigger, not a fact about the member: never
  -- stored. members_start_fresh_not_stored holds it to false afterwards.
  new.start_fresh := false;

  return new;
end;
$$;
