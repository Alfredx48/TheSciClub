-- ============================================================================
-- Welcome back checks for an account before it sends anything
-- ============================================================================
-- The owner, 2026-12-08: "First check if the number or email is in the system
-- then send a code if it is or show a redirect screen explaining the number or
-- email is not in the system with one button to try a different account and
-- another to request an invite".
--
-- Until now Welcome back texted any US number a code, so it could not be used
-- to learn which numbers are members' (2026-12-03). The owner has since said
-- membership is not secret, and asked for this.
--
-- An account is there for a number when an account signs in with it, or when
-- it is a number given on a profile before codes that claim-number can still
-- hand over (20261204010000). For an email, when an account has that address.
-- Deleted accounts do not count. Expand only: one new function.
-- ============================================================================

create function public.sign_in_account_exists(p_phone text default null, p_email text default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with n as (
    select case
             when length(d) = 10 then '1' || d
             else d
           end as phone
      from (select regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') as d) x
  )
  select case
    when p_phone is not null then
      (select phone from n) ~ '^1[0-9]{10}$'
      and (
        exists (
          select 1 from auth.users u
           where u.phone = (select phone from n) and u.deleted_at is null
        )
        or exists (
          select 1 from private.numbers_given_before_codes g
           where g.phone = (select phone from n) and g.claimed_at is null
        )
      )
    when p_email is not null then
      exists (
        select 1 from auth.users u
         where lower(u.email::text) = lower(btrim(p_email)) and u.deleted_at is null
      )
    else false
  end;
$$;

revoke all on function public.sign_in_account_exists(text, text) from public;
grant execute on function public.sign_in_account_exists(text, text) to anon, authenticated;

comment on function public.sign_in_account_exists(text, text) is
  'Whether Welcome back has an account to send a code or link to, for a number (digits, with the 1) or an email. See 20261208170000.';
