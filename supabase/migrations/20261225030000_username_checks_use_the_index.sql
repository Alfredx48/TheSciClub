-- ============================================================================
-- Checking a username looks it up instead of reading every member
-- ============================================================================
-- username_available compared lower(username) with normalize_email(name), so
-- it read every member and normalised the typed name again for each of them.
-- suggest_usernames asks it about every name it considers, so one call did
-- that five times or more.
--
-- The columns are citext, so = already ignores capitals, and their unique
-- indexes (members_username_key, onboarding_progress_held_username_key)
-- answer it directly. The typed name is normalised once, in a subquery.
--
-- The answers are the same. Both ways lower the stored name; citext also
-- lowers the typed one a second time, which changes nothing in a name that
-- username_is_valid lets through (a-z, 0-9, dot and underscore only). Any
-- other name is refused by that check, whatever the lookups say.
--
-- Same name, arguments and grants: installed apps notice nothing.
-- ============================================================================

create or replace function public.username_available(name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and private.username_is_valid(public.normalize_email(name))
     and not private.username_is_reserved(public.normalize_email(name))
     and not exists (
       select 1 from public.members m
        where m.username operator(extensions.=) (select public.normalize_email(name))::extensions.citext
          and m.id <> auth.uid()
     )
     -- Taken, too, when somebody else is holding it while they join.
     and not exists (
       select 1 from public.onboarding_progress p
        where p.held_username operator(extensions.=) (select public.normalize_email(name))::extensions.citext
          and p.user_id <> auth.uid()
     );
$$;
revoke all on function public.username_available(text) from public, anon;
grant execute on function public.username_available(text) to authenticated;
