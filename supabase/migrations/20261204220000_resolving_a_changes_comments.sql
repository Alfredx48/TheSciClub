-- ============================================================================
-- Resolving a change's comments
-- ============================================================================
-- The owner, 2026-12-04: "add a resolved button on the comments discussion. We can have two
-- sections. Open comments and resolved." In the admin site's Discussion (admin/discussion.tsx)
-- an administrator marks a change's comments resolved; every administrator sees the same.
--
-- A change is known by its key, as its comments are (change_log_comments, 20261130210000).
-- public.change_log_resolved holds the resolved ones: a row is resolved as of its time, no row
-- is open. A comment written after that time opens the talk again (the admin site compares the
-- two), so nothing here has to watch the comments.
--
-- Nobody reads or writes it directly (row level security with no policy); two functions for
-- administrators do:
--   admin_change_log_resolved()                 the resolved ones, with who resolved each
--   admin_resolve_change(change, resolved)      resolve one (again, as of now), or open it
--
-- Used by the admin site only. Additive: the shipped apps never ask for it, and an admin site
-- without it shows every comment as open.
--
-- Undo: supabase/undo/20261204220000.sql.
-- ============================================================================

create table public.change_log_resolved (
  change_key text primary key check (change_key ~ '^[0-9a-f]{12}$'),
  resolved_by uuid references public.members (id) on delete set null,
  -- clock_timestamp(), as the comments: compared with a comment's time to the instant.
  resolved_at timestamptz not null default clock_timestamp()
);

comment on table public.change_log_resolved is
  'The changes whose comments an administrator marked resolved, by the change log''s key, as of resolved_at: a later comment opens them again. Read and written only through admin_change_log_resolved and admin_resolve_change.';

alter table public.change_log_resolved enable row level security;
revoke all on table public.change_log_resolved from public, anon, authenticated;

create function public.admin_change_log_resolved()
returns table (change_key text, resolved_by text, resolved_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only administrators see which comments are resolved.' using errcode = '42501';
  end if;

  return query
    select r.change_key, m.display_name::text, r.resolved_at
      from public.change_log_resolved r
      left join public.members m on m.id = r.resolved_by
     order by r.resolved_at desc;
end;
$$;

comment on function public.admin_change_log_resolved() is
  'For administrators: the changes whose comments are marked resolved, who marked each and when.';

create function public.admin_resolve_change(change text, resolved boolean)
returns timestamptz
language plpgsql volatile security definer set search_path = '' as $$
declare
  resolved_when timestamptz;
begin
  if not public.is_admin() then
    raise exception 'Only administrators resolve comments.' using errcode = '42501';
  end if;
  if change is null or change !~ '^[0-9a-f]{12}$' then
    raise exception 'That is not a change''s key.' using errcode = '22023';
  end if;

  if coalesce(resolved, false) then
    -- Resolved again after a later comment: as of now, by whoever did it this time.
    insert into public.change_log_resolved as r (change_key, resolved_by)
    values (change, (select auth.uid()))
    on conflict on constraint change_log_resolved_pkey
      do update set resolved_by = excluded.resolved_by, resolved_at = clock_timestamp()
    returning r.resolved_at into resolved_when;
  else
    delete from public.change_log_resolved r where r.change_key = change;
  end if;
  return resolved_when;
end;
$$;

comment on function public.admin_resolve_change(text, boolean) is
  'For administrators: mark a change''s comments resolved as of now, or open them again. Returns when it was resolved, or null.';

revoke all on function public.admin_change_log_resolved() from public, anon;
revoke all on function public.admin_resolve_change(text, boolean) from public, anon;
grant execute on function public.admin_change_log_resolved() to authenticated;
grant execute on function public.admin_resolve_change(text, boolean) to authenticated;
