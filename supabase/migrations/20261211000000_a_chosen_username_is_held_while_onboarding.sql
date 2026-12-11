-- ============================================================================
-- The username somebody picks while joining is held for them
-- ============================================================================
-- The owner, 2026-12-11: "I was just told at the end the username was taken
-- and had to start over", then "Build and put on staging" for holding it.
--
-- The username step checked the name (username_available), but nothing kept
-- it: the member row, and its unique username, is written only at the last
-- step (src/routes/onboarding/submit-onboarding.ts), so anybody could take
-- the name in between, and somebody who left halfway and came back days
-- later could find it gone at the very end.
--
-- Now the name is held on the account's saved progress
-- (onboarding_progress, 20261015015000) the moment the step shows it as
-- available. While it is held:
--
--   username_available  says it is taken, to everybody else, so the check
--                       and the suggestions (suggest_usernames asks it)
--                       pass it over;
--   members             refuses it to anybody else, on joining or on
--                       changing a username, with the same refusal as the
--                       unique index (members_username_key), so apps
--                       already installed read it as they always have.
--
-- The hold goes with the progress row: when the member is made (with that
-- name or another), when the account goes, or after 90 days untouched. One
-- name an account: picking another lets the first go.
--
-- Expand only: a column and a function added, two functions given one more
-- condition, a trigger added. Installed apps that never hold a name work as
-- before.
-- ============================================================================

alter table public.onboarding_progress
  add column held_username extensions.citext;

create unique index onboarding_progress_held_username_key
  on public.onboarding_progress (held_username)
  where held_username is not null;

comment on column public.onboarding_progress.held_username is
  'The username this account picked while joining, kept from everybody else until it joins. See 20261211000000.';

-- Taken, too, when somebody else is holding it.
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
        where lower(m.username::text) = public.normalize_email(name)
          and m.id <> auth.uid()
     )
     and not exists (
       select 1 from public.onboarding_progress p
        where lower(p.held_username::text) = public.normalize_email(name)
          and p.user_id <> auth.uid()
     );
$$;
revoke all on function public.username_available(text) from public, anon;
grant execute on function public.username_available(text) to authenticated;

-- For the username step, once the name shows as available: hold it. True when
-- it is this account's now; false when it is taken, reserved, the wrong shape
-- or somebody else got to it first. A member already has a username, so for
-- one this only answers whether the name is free.
create or replace function public.hold_username(name text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  wanted text := public.normalize_email(name);
begin
  if me is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if not public.username_available(wanted) then
    return false;
  end if;
  if exists (select 1 from public.members m where m.id = me) then
    return true;
  end if;

  -- No progress yet is unusual (the wizard saves on reaching this step), so
  -- the row starts at this step with no answers; the next save fills it.
  insert into public.onboarding_progress as p (user_id, step, held_username, updated_at)
  values (me, 'username', wanted, now())
  on conflict (user_id) do update
    set held_username = excluded.held_username, updated_at = excluded.updated_at;
  return true;
exception
  -- Somebody else held it in the same moment.
  when unique_violation then
    return false;
end;
$$;
revoke all on function public.hold_username(text) from public, anon;
grant execute on function public.hold_username(text) to authenticated;

comment on function public.hold_username(text) is
  'Holds a username for the signed-in account while it joins. See 20261211000000.';

-- Nobody else joins with, or changes to, a held name. Said as the unique index
-- says it, so every app and set_my_username read it as taken.
create or replace function private.members_username_not_held()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.onboarding_progress p
     where lower(p.held_username::text) = lower(new.username::text)
       and p.user_id <> new.id
  ) then
    raise exception 'duplicate key value violates unique constraint "members_username_key"'
      using errcode = '23505', constraint = 'members_username_key',
            detail = 'That username is held by somebody who is joining.';
  end if;
  return new;
end;
$$;
revoke all on function private.members_username_not_held() from public, anon, authenticated;

create trigger members_username_not_held
  before insert or update of username on public.members
  for each row execute function private.members_username_not_held();
