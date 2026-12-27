-- Undo 20261227220000_remove_and_block_is_about_one_member.sql. Release an app
-- from before it first: the one that came with it calls admin_remove_and_block.

set local lock_timeout = '2s';

CREATE OR REPLACE FUNCTION private.apply_strikes(who uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  target_is_admin boolean;
  address text;
  phone_number text;
begin
  select m.is_admin into target_is_admin from public.members m where m.id = who;
  if not found or target_is_admin then
    return 'none';
  end if;
  if private.strike_total(who) < public.strike_limit() then
    return 'none';
  end if;

  if exists (select 1 from public.member_strike_pauses p where p.member_id = who and p.undone_at is null) then
    -- Closed for good: blocked, then removed, as removeAndBlock does.
    address := private.confirmed_email(who);
    select nullif(btrim(coalesce(u.phone, '')), '') into phone_number from auth.users u where u.id = who;
    if address is not null then
      insert into public.blocked_emails (email, blocked_by, note)
      values (address::extensions.citext, auth.uid(), 'Three strikes after a pause for strikes.')
      on conflict do nothing;
    end if;
    if phone_number is not null then
      insert into public.blocked_numbers (phone_raw, reason, blocked_by)
      values (phone_number, 'Three strikes after a pause for strikes.', auth.uid())
      on conflict do nothing;
    end if;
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
  target_email text := private.confirmed_email(target);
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

  update public.invites
     set status = 'revoked', revoked_at = now()
   where phone = target_phone
     and status in ('pending', 'consumed');

  if target_member is not null then
    update public.invites
       set status = 'revoked', revoked_at = now()
     where invited_by_member_id = target_member
       and status = 'pending';

    delete from public.members where id = target_member;
  end if;

  insert into public.blocked_numbers (phone_raw, reason, blocked_by)
  values (target_phone, nullif(btrim(coalesce(block_reason, '')), ''), auth.uid())
  on conflict do nothing;
end;
$function$;

drop function public.admin_remove_and_block(uuid, text);
drop function private.block_sign_in_of(uuid, text);
