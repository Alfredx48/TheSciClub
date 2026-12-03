-- ============================================================================
-- A number given on a profile before "Text me a code" can sign in, once
-- ============================================================================
-- Members gave a number for event hosts (members.phone) long before a number
-- could sign in. Welcome back's Text me a code makes no account, so such a
-- member was told to sign in another way and confirm the number on Me →
-- Account. Now (the owner, 2026-12-03) claim-number texts that number a code
-- itself, and once the code is typed, the one account whose profile has it
-- gets it as its number to sign in with, and is signed in.
--
-- The code proves the phone is in the hand of whoever typed it. What it cannot
-- prove is that the number on the profile was ever the member's own, so:
--
--  * only numbers on a profile when this ran, of accounts with no number to
--    sign in with yet (numbers given later are confirmed on Me → Account);
--  * a number on two profiles (a shared phone, a caregiver's) signs in to
--    neither;
--  * the account is active, not banned, and its email is confirmed: the
--    sign-in that follows is a one-time link to that address, made by Auth
--    and handed to the phone, and the address is emailed to say so;
--  * once only: a number claimed, or taken off the profile, is done.
--
-- Nobody calls these but claim-number, with the service key. Expand only: a
-- new table and two functions.
-- ============================================================================

create table private.numbers_given_before_codes (
  member_id uuid primary key references public.members (id) on delete cascade,
  phone text not null check (phone ~ '^1[0-9]{10}$'),
  claimed_at timestamptz
);

insert into private.numbers_given_before_codes (member_id, phone)
select m.id, regexp_replace(m.phone, '\D', '', 'g')
from public.members m
join auth.users u on u.id = m.id
where regexp_replace(coalesce(m.phone, ''), '\D', '', 'g') ~ '^1[0-9]{10}$'
  and coalesce(u.phone, '') = '';

create index numbers_given_before_codes_phone on private.numbers_given_before_codes (phone);

alter table private.numbers_given_before_codes enable row level security;
revoke all on table private.numbers_given_before_codes from public, anon, authenticated;

-- Codes asked for through claim-number, to keep it from texting any number
-- without end: three an hour to a number, sixty an hour in all. Twilio Verify
-- has its own limits too.
create table private.number_claim_sends (
  phone text not null,
  at timestamptz not null default now()
);

create index number_claim_sends_at on private.number_claim_sends (at);

alter table private.number_claim_sends enable row level security;
revoke all on table private.number_claim_sends from public, anon, authenticated;

create function public.number_claim_may_send(p_phone text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_phone is null or p_phone !~ '^1[0-9]{10}$' then
    return false;
  end if;
  delete from private.number_claim_sends where at < now() - interval '1 day';
  if (select count(*) from private.number_claim_sends
      where phone = p_phone and at > now() - interval '1 hour') >= 3
     or (select count(*) from private.number_claim_sends
         where at > now() - interval '1 hour') >= 60 then
    return false;
  end if;
  insert into private.number_claim_sends (phone) values (p_phone);
  return true;
end;
$$;

-- After the code: the account the number now signs in to, and its address,
-- or no row. Adds the number to the account as Auth does when a member
-- confirms one on Me → Account (a confirmed phone and a 'phone' identity,
-- so Remove works there as for any other).
create function public.claim_number_given_before_codes(p_phone text)
returns table (member_id uuid, email text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.number_claim_may_send(text) from public, anon, authenticated;
revoke all on function public.claim_number_given_before_codes(text) from public, anon, authenticated;
grant execute on function public.number_claim_may_send(text) to service_role;
grant execute on function public.claim_number_given_before_codes(text) to service_role;

comment on function public.claim_number_given_before_codes(text) is
  'claim-number only: after its texted code, adds a number given on a profile before 20261204010000 to that one account as its number to sign in with.';
