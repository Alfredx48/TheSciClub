-- ============================================================================
-- An administrator sees the emails the club sent a member, on their page
-- ============================================================================
-- The owner, 2026-12-02: "Can we keep track of which emails have been sent
-- and see them as admins on their peer pages?"
--
-- They are already kept: every email the club sends goes through Resend, and
-- resend-events writes what became of each into delivery_log (20261122090000)
-- with its subject and a hash of the address, never the address, for 90 days.
-- Admin › Sent on the admin site looks one address up.
--
-- admin_member_emails reads the same rows for one member's sign-in address:
-- each email once, as it last stood (sent, then delivered, bounced…), newest
-- first, the latest 50. Only the address the account has now: an email sent
-- to one they had before is not listed. Only the club's administrators.
--
-- Expand only: a new function.
-- ============================================================================

create function public.admin_member_emails(p_member uuid)
returns table (sent_at timestamptz, subject text, outcome text, reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  wanted text;
begin
  if not public.is_admin() then
    raise exception 'Only administrators read what was sent.' using errcode = '42501';
  end if;

  select encode(sha256(convert_to(lower(trim(u.email::text)), 'UTF8')), 'hex')
    into wanted
    from auth.users u
   where u.id = p_member and u.email is not null;
  if wanted is null then
    return;
  end if;

  return query
    select e.first_at, e.kind, e.outcome, e.reason
      from (
        select distinct on (coalesce(l.message_id, l.id::text))
               l.kind, l.outcome, l.reason,
               min(l.at) over (partition by coalesce(l.message_id, l.id::text)) as first_at
          from public.delivery_log l
         where l.channel = 'email' and l.address_hash = wanted
         order by coalesce(l.message_id, l.id::text), l.at desc, l.id desc
      ) e
     order by e.first_at desc
     limit 50;
end;
$$;

revoke all on function public.admin_member_emails(uuid) from public, anon;
grant execute on function public.admin_member_emails(uuid) to authenticated;

notify pgrst, 'reload schema';
