-- ============================================================================
-- Joining: the address is confirmed by a link, not a code
-- ============================================================================
-- The owner, 2026-12-08: "For e-mail it should be e-mail me a link. With
-- e-mails let's use links. It is easier than copying and pasting a code. So
-- instead of the last screen being a code, have it be a blocking message in
-- the app, verify e-mail by clicking link in e-mail. With a resend e-mail
-- button or change e-mail button".
--
-- Accounts in by an invite link at another address, or by an event's code,
-- confirm their address afterwards (20261104110000). That was a code, so the
-- address's real owner could not confirm a stranger's account with one tap.
-- Now it is a link, and the email also has "This was not me", as the email
-- for adding an address has (20261208140000). Both open a page that asks for
-- a tap, so a mail service opening every link confirms nothing.
--
--   * prove-email sends the link (start_email_proof with p_link): it lasts
--     an hour, and only its salted hash is kept, as the code's was. Older
--     apps still ask for a code, and still get one.
--   * prove_email_by_link and decline_email_proof are what the page calls,
--     signed in or not: the link itself is the proof.
--   * "This was not me" ends the link, sends nothing more to that address
--     for the account, and puts a line in Admin › Errors (the owner: "plus
--     notify admins of the issue"). The joiner is told, and only Change
--     email moves them on.
--   * Change email (change_unproven_email) is for these accounts only: one
--     let in because its address was invited never has an unproven address.
--     The new address must not be blocked or another account's, and it is
--     confirmed the same way.
-- ============================================================================

alter table private.email_proofs
  add column by_link boolean not null default false;

alter table private.unproven_emails
  add column declined_address text,
  add column declined_at timestamptz;

comment on column private.unproven_emails.declined_address is
  'The address whose owner tapped This was not me: nothing more is sent to it for this account. See 20261208160000.';

-- --------------------------------------------------------- prove-email --
-- p_link: an hour's link rather than a 10-minute code.
create function public.start_email_proof(p_account uuid, p_code_hash text, p_link boolean)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.start_email_proof(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.start_email_proof(uuid, text, boolean) to service_role;

-- The code, for older apps: the same rules, and the same declined address.
create or replace function public.start_email_proof(p_account uuid, p_code_hash text)
returns text
language sql
volatile
security definer
set search_path = ''
as $$
  select public.start_email_proof(p_account, p_code_hash, false);
$$;

-- ------------------------------------------------------------ the link --
-- The link's token, hashed as prove-email hashes it: sha256 of
-- "<account>:<token>", in hex.
create function private.email_link_hash(p_account uuid, p_token text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(p_account::text || ':' || btrim(p_token), 'sha256'), 'hex');
$$;

revoke all on function private.email_link_hash(uuid, text) from public, anon, authenticated;

-- 'proved'; 'done' when there was nothing left to confirm; 'gone' for a link
-- that is wrong, used, replaced or past its hour.
create function public.prove_email_by_link(p_account uuid, p_token text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.prove_email_by_link(uuid, text) from public;
grant execute on function public.prove_email_by_link(uuid, text) to anon, authenticated;

-- True when a waiting link was ended. Its own link is needed, unexpired or
-- not: the owner may read the email late.
create function public.decline_email_proof(p_account uuid, p_token text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.decline_email_proof(uuid, text) from public;
grant execute on function public.decline_email_proof(uuid, text) to anon, authenticated;

-- ----------------------------------------------------------- the joiner --
-- null when there is nothing to confirm; otherwise the address, and whether
-- its owner said it was not them.
create function public.my_email_proof()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'address', lower(u.email::text),
           'declined', p.declined_address is not null and lower(p.declined_address) = lower(u.email::text)
         )
    from auth.users u
    join private.unproven_emails p on p.account = u.id
   where u.id = auth.uid();
$$;

revoke all on function public.my_email_proof() from public, anon;
grant execute on function public.my_email_proof() to authenticated;

-- ------------------------------------------------------- Change email --
-- For prove-email only. 'changed', or why not: 'unproven' (nothing to
-- change: the address is proved, or never needed proving), 'bad', 'same',
-- 'blocked', 'taken'.
create function public.change_unproven_email(p_account uuid, p_address text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.change_unproven_email(uuid, text) from public, anon, authenticated;
grant execute on function public.change_unproven_email(uuid, text) to service_role;
