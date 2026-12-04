-- ============================================================================
-- Admin → Members can filter by how each member signs in and signed up
-- ============================================================================
-- The owner, 2026-12-04: filters for "signs in with Google or Apple", and for
-- what each member signed up with: email, phone, Google or Apple.
--
-- Each way in is an identity Supabase keeps (auth.identities: email, phone,
-- google, apple); the first one made is how the account was made, as Admin
-- Stats counts it (admin_sign_in_methods, 20261202000000). This gives both
-- for every member, providers only: no addresses, numbers or tokens.
--
-- Only for an administrator, as admin_member_ways. Expand only: a new function.
-- ============================================================================

create or replace function public.admin_member_sign_in_ways()
returns table (
  member_id uuid,
  signed_up_with text,
  linked text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return query
    select m.id,
           (array_agg(i.provider::text order by i.created_at, i.id))[1],
           array_agg(distinct i.provider::text)
      from public.members m
      join auth.identities i on i.user_id = m.id
     where not m.is_seed
     group by m.id;
end;
$$;

comment on function public.admin_member_sign_in_ways() is
  'For Admin → Members: the way each member signed up and every way in linked to their account. See 20261204180000.';

revoke all on function public.admin_member_sign_in_ways() from public, anon;
grant execute on function public.admin_member_sign_in_ways() to authenticated;
