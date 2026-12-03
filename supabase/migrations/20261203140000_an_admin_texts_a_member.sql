-- ============================================================================
-- An administrator texts a member from their own Messages app
-- ============================================================================
-- Create email (20261121010000) needs an address, and a member whose account
-- is a phone number has none, so their page had no card at all. Create text
-- opens the administrator's own Messages app on the same message, written
-- and addressed; the club sends nothing.
--
-- All the page needs is the number: the one Auth confirmed for the account
-- (private.confirmed_phone, 20261130100000; 1 and ten digits), which Admin →
-- Members already shows administrators as how the member signs in. Not
-- members.phone: that one is given for events, to the hosts of events the
-- member is going to. This hands over that one number, for one member, to
-- the club's administrators and nobody else.
--
-- Expand only: a new function.
-- ============================================================================

create function public.admin_member_phone(p_member uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return private.confirmed_phone(p_member);
end;
$$;

revoke all on function public.admin_member_phone(uuid) from public, anon;
grant execute on function public.admin_member_phone(uuid) to authenticated;

comment on function public.admin_member_phone(uuid) is
  'To administrators: the number a member signs in with, for Create text on their page. See 20261203140000.';
