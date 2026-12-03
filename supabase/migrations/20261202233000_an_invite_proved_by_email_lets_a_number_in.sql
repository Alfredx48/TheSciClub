-- ============================================================================
-- A number refused at sign-up can prove the email its invite went to
-- ============================================================================
-- The owner, 2026-12-02: people sent an invite by email open its link in one
-- place and join by text in another (the iPhone app, mostly), so the link's
-- token is not with them and their number is on no invite: "This number isn't
-- on the list", and only Request an invite. The refused screen now asks for
-- the email the invite may have gone to, and emails it a code
-- (prove-invite, number mode). The right code puts the number on that
-- invite, so the sign-up hook (20261130100000) lets the number in, as it
-- lets in any number an invite carries.
--
-- As start_invite_proof and finish_invite_proof (20261102040000), with no
-- account yet: keyed by the number instead. The same limits: a code lasts 10
-- minutes and takes 5 tries; one send a minute and 3 an hour per number, 5
-- an hour per address across both kinds. Every refusal is the same `false`,
-- and the function tells nobody which.
--
-- Expand only: a new table and two new functions, for prove-invite's service
-- role. Nothing the iPhone app calls changes.
-- ============================================================================

create table if not exists public.number_invite_proofs (
  number text primary key check (number ~ '^1[0-9]{10}$'),
  invite_id uuid not null references public.invites (id) on delete cascade,
  email text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  tries smallint not null default 0,
  sent_at timestamptz not null default now(),
  sends smallint not null default 1,
  window_started_at timestamptz not null default now()
);

comment on table public.number_invite_proofs is
  'A code emailed to the address an invite went to, for a phone number refused at sign-up. Read and written only by the functions below. See 20261202233000.';

create index if not exists number_invite_proofs_email_idx on public.number_invite_proofs (email);

alter table public.number_invite_proofs enable row level security;
revoke all on public.number_invite_proofs from public, anon, authenticated;

-- True when a code should be emailed to this address for this number.
create or replace function public.start_number_invite_proof(
  p_number text,
  p_email text,
  p_code_hash text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  digits text := regexp_replace(coalesce(p_number, ''), '\D', '', 'g');
  address text := lower(btrim(coalesce(p_email, '')));
  invite uuid;
  mine public.number_invite_proofs%rowtype;
begin
  delete from public.number_invite_proofs where expires_at < now() - interval '1 day';

  if digits !~ '^1[0-9]{10}$' or address = '' or coalesce(p_code_hash, '') = '' then
    return false;
  end if;
  if public.is_blocked(digits) or public.is_blocked_email(address) then
    return false;
  end if;

  select i.id into invite
    from public.invites i
   where i.status = 'pending'
     and lower(i.email::text) = address
     and i.claimed_by is null
   order by i.created_at desc
   limit 1;
  if invite is null then
    return false;
  end if;

  -- Per address, both kinds of proof together.
  if (select coalesce(sum(p.sends), 0)
        from public.number_invite_proofs p
       where p.email = address
         and p.window_started_at > now() - interval '1 hour')
     + (select coalesce(sum(p.sends), 0)
          from public.invite_proofs p
         where p.email = address
           and p.window_started_at > now() - interval '1 hour') >= 5 then
    return false;
  end if;

  select * into mine from public.number_invite_proofs p where p.number = digits for update;
  if found then
    if mine.sent_at > now() - interval '1 minute' then
      return false;
    end if;
    if mine.window_started_at > now() - interval '1 hour' and mine.sends >= 3 then
      return false;
    end if;
  end if;

  insert into public.number_invite_proofs (number, invite_id, email, code_hash, expires_at)
  values (digits, invite, address, p_code_hash, now() + interval '10 minutes')
  on conflict on constraint number_invite_proofs_pkey do update
    set invite_id = excluded.invite_id,
        email = excluded.email,
        code_hash = excluded.code_hash,
        expires_at = excluded.expires_at,
        tries = 0,
        sent_at = now(),
        sends = case
          when public.number_invite_proofs.window_started_at > now() - interval '1 hour'
            then public.number_invite_proofs.sends + 1
          else 1
        end,
        window_started_at = case
          when public.number_invite_proofs.window_started_at > now() - interval '1 hour'
            then public.number_invite_proofs.window_started_at
          else now()
        end;
  return true;
end;
$$;
comment on function public.start_number_invite_proof(text, text, text) is
  'True when a code should be emailed to this address for this phone number. Never tell the caller which. See 20261202233000.';

-- The right code puts the number on the invite: phone_raw, from which the
-- generated `phone` the sign-up hook, i_am_invited and the members trigger
-- compare is made. Another live invite already holding the number (it would
-- have let them in) or anything else that stops the write is a plain false.
create or replace function public.finish_number_invite_proof(p_number text, p_code_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  digits text := regexp_replace(coalesce(p_number, ''), '\D', '', 'g');
  proof public.number_invite_proofs%rowtype;
  placed boolean := false;
begin
  select * into proof from public.number_invite_proofs p where p.number = digits for update;
  if not found or proof.expires_at < now() or proof.tries >= 5 then
    return false;
  end if;
  if proof.code_hash is distinct from p_code_hash then
    update public.number_invite_proofs p set tries = tries + 1 where p.number = digits;
    return false;
  end if;
  if public.is_blocked(digits) then
    return false;
  end if;

  begin
    update public.invites
       set phone_raw = digits
     where id = proof.invite_id
       and status = 'pending'
       and claimed_by is null;
    placed := found;
  exception when unique_violation then
    placed := false;
  end;

  delete from public.number_invite_proofs p where p.number = digits;
  return placed;
end;
$$;
comment on function public.finish_number_invite_proof(text, text) is
  'Puts the phone number on the invite if the code is right, so it may join by text. See 20261202233000.';

revoke all on function public.start_number_invite_proof(text, text, text) from public, anon, authenticated;
revoke all on function public.finish_number_invite_proof(text, text) from public, anon, authenticated;
grant execute on function public.start_number_invite_proof(text, text, text) to service_role;
grant execute on function public.finish_number_invite_proof(text, text) to service_role;
