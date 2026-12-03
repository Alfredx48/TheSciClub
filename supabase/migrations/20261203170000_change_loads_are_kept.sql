-- ============================================================================
-- The change log keeps each released change's database load
-- ============================================================================
-- The owner, 2026-12-03: "keep a permanent record" of the load figures. The
-- change log measures a released change from the request counts
-- (admin_request_counts, 20261203160000), which reach back only 21 days, and
-- lists a change's calls for 14. Once a change has 7 whole days of requests
-- since its release, the first administrator to open the change log saves its
-- figure here, and from then on the change log shows the saved one.
--
--   admin_change_loads()               every saved figure
--   admin_keep_change_load(...)        saves one; a change's first figure stays
--
-- Administrators only. Undo: supabase/undo/20261203170000.sql.
-- ============================================================================

create table public.change_loads (
  change_key text primary key check (change_key ~ '^[0-9a-f]{12}$'),
  sha text not null check (sha ~ '^[0-9a-f]{7,40}$'),
  released_at timestamptz not null,
  -- Extra requests a day, and its share of all requests.
  per_day integer not null,
  share double precision not null,
  -- Whole days of requests it was measured over.
  days integer not null check (days between 1 and 30),
  -- Each call: endpoint, kind, perDay, basis, perItem, at.
  calls jsonb not null check (jsonb_typeof(calls) = 'array' and pg_column_size(calls) < 20000),
  kept_at timestamptz not null default now()
);

comment on table public.change_loads is
  'Each released change''s database load as the admin site''s change log measured it a week after the release, by the change''s key. Read and written only through admin_change_loads and admin_keep_change_load.';

alter table public.change_loads enable row level security;
revoke all on table public.change_loads from public, anon, authenticated;

create function public.admin_change_loads()
returns setof public.change_loads
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only administrators read the change log.' using errcode = '42501';
  end if;
  return query select * from public.change_loads;
end;
$$;

create function public.admin_keep_change_load(
  p_key text, p_sha text, p_released_at timestamptz, p_per_day integer,
  p_share double precision, p_days integer, p_calls jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only administrators keep the change log.' using errcode = '42501';
  end if;
  insert into public.change_loads (change_key, sha, released_at, per_day, share, days, calls)
  values (p_key, p_sha, p_released_at, p_per_day, p_share, p_days, p_calls)
  on conflict (change_key) do nothing;
end;
$$;

revoke all on function public.admin_change_loads() from public, anon;
revoke all on function public.admin_keep_change_load(text, text, timestamptz, integer, double precision, integer, jsonb) from public, anon;
grant execute on function public.admin_change_loads() to authenticated;
grant execute on function public.admin_keep_change_load(text, text, timestamptz, integer, double precision, integer, jsonb) to authenticated;
