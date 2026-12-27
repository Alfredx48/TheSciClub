-- ============================================================================
-- Remove and block is about one member
-- ============================================================================
--   - admin_remove_and_block takes the member. It blocks the email address and
--     the number they confirmed, both, and removes only them, in one step.
--   - Only what they confirmed counts. The same for an account closed by strikes.
--   - With nothing confirmed to block it says so and removes nobody.
--   - A profile nobody signs in to has its number blocked, as before, unless
--     another member signs in with that number.
--   - admin_block_number no longer removes anybody.
--   - Removing a member withdraws an invite waiting for their number too.
--
-- Undo: supabase/undo/20261227220000.sql.
-- ============================================================================

set local lock_timeout = '2s';

create function private.block_sign_in_of(target uuid, why text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  address text := case when not private.email_unproven(target)
                       then private.confirmed_email(target) end;
  number_ text := private.confirmed_phone(target);
begin
  if address is not null then
    insert into public.blocked_emails (email, blocked_by, note)
    values (address::extensions.citext, auth.uid(), why)
    on conflict do nothing;
  end if;
  if number_ is not null then
    insert into public.blocked_numbers (phone_raw, reason, blocked_by)
    values (number_, why, auth.uid())
    on conflict do nothing;
  end if;
  return address is not null or number_ is not null;
end;
$$;
revoke all on function private.block_sign_in_of(uuid, text) from public, anon, authenticated;

create function public.admin_remove_and_block(target uuid, reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := nullif(btrim(coalesce(reason, '')), '');
  typed text;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator';
  end if;
  if target = auth.uid() then
    raise exception 'You cannot delete your own account from here';
  end if;
  -- Held, so what is blocked and who is removed are the same account.
  select public.normalize_phone(m.phone) into typed
    from public.members m where m.id = target for update;
  if not found then
    raise exception 'No such member';
  end if;
  if exists (select 1 from public.members m where m.id = target and m.is_admin) then
    raise exception 'An administrator cannot be deleted from the application';
  end if;
  perform 1 from auth.users u where u.id = target for no key update;
  if found then
    if not private.block_sign_in_of(target, why) then
      raise exception 'They never confirmed an email address or a number, so there is nothing to block. Remove them without blocking.';
    end if;
  elsif coalesce(typed, '') = '' then
    raise exception 'They have no email address or number on file to block. Remove them without blocking.';
  else
    -- Refuses a number another member signs in with.
    perform public.admin_block_number(typed, why);
  end if;
  perform public.admin_delete_member(target);
end;
$$;
revoke all on function public.admin_remove_and_block(uuid, text) from public, anon;
grant execute on function public.admin_remove_and_block(uuid, text) to authenticated;

CREATE OR REPLACE FUNCTION private.apply_strikes(who uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  target_is_admin boolean;
begin
  select m.is_admin into target_is_admin from public.members m where m.id = who;
  if not found or target_is_admin then
    return 'none';
  end if;
  if private.strike_total(who) < public.strike_limit() then
    return 'none';
  end if;

  if exists (select 1 from public.member_strike_pauses p where p.member_id = who and p.undone_at is null) then
    -- Closed for good: blocked, then removed, as admin_remove_and_block does.
    perform private.block_sign_in_of(who, 'Three strikes after a pause for strikes.');
    perform public.admin_delete_member(who);
    return 'closed';
  end if;

  insert into public.member_strike_pauses (member_id, ends_at)
  values (who, clock_timestamp() + interval '30 days');
  update public.members set status = 'suspended' where id = who and status = 'active';
  return 'paused';
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_delete_member(target uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  target_is_admin boolean;
  -- Only what they confirmed is theirs.
  target_email text := case when not private.email_unproven(target)
                            then private.confirmed_email(target) end;
  target_phone text := private.confirmed_phone(target);
begin
  if not public.is_admin() then
    raise exception 'Not an administrator';
  end if;
  if target = auth.uid() then
    raise exception 'You cannot delete your own account from here';
  end if;

  select is_admin into target_is_admin from public.members where id = target;
  if not found then
    raise exception 'No such member';
  end if;
  if target_is_admin then
    -- Deliberate: an administrator is removed by the service role, so two
    -- administrators cannot lock each other out of the club they run.
    raise exception 'An administrator cannot be deleted from the application';
  end if;

  -- Their own invite, and any other live one that would let the same account
  -- back in, is revoked (20261020010000 says why).
  update public.invites
     set status = 'revoked', revoked_at = now()
   where status in ('pending', 'consumed')
     and (
       id = (select invite_id from public.members where id = target)
       or claimed_by = target
       or (target_email is not null and lower(email::text) = target_email)
       or (target_phone is not null and phone = target_phone)
     );

  -- Invites they issued that nobody has used yet go with them.
  update public.invites
     set status = 'revoked', revoked_at = now()
   where invited_by_member_id = target
     and status = 'pending';

  delete from public.members where id = target;
  perform private.forget_sign_in_log(target);
  delete from auth.users where id = target;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_block_number(raw_phone text, block_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  target_phone text := public.normalize_phone(raw_phone);
  target_member uuid;
  target_is_admin boolean;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator';
  end if;
  if target_phone = '' then
    raise exception 'No number given';
  end if;

  select m.id, m.is_admin into target_member, target_is_admin
    from public.members m
    join auth.users u on u.id = m.id
   where public.normalize_phone(u.phone) = target_phone;

  if target_member = auth.uid() then
    raise exception 'You cannot block your own number';
  end if;
  if target_is_admin then
    raise exception 'An administrator cannot be blocked from the application';
  end if;
  if target_member is not null then
    raise exception 'A member signs in with that number. Remove and block them from their own row.';
  end if;

  update public.invites
     set status = 'revoked', revoked_at = now()
   where phone = target_phone
     and status in ('pending', 'consumed');

  insert into public.blocked_numbers (phone_raw, reason, blocked_by)
  values (target_phone, nullif(btrim(coalesce(block_reason, '')), ''), auth.uid())
  on conflict do nothing;
end;
$function$;
