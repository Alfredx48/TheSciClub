-- ============================================================================
-- Rollouts: a feature switched on a little at a time (the owner, 2026-11-30)
-- ============================================================================
-- A flag the app's code reads, set in Admin → Stats → Rollouts: off, on for
-- administrators only, on for some members (a share, by a hash of the account
-- and the flag, so the same members each time and more as the share grows),
-- or on for everybody. Administrators always have a flag that is not off, so
-- they can try it first. Switching it off takes it away at once, with no
-- release. Nothing is kept about any member, so the Privacy Policy is
-- unchanged.
-- ============================================================================

create table public.feature_flags (
  key text primary key check (key ~ '^[a-z0-9-]{2,40}$'),
  state text not null default 'off' check (state in ('off', 'admins', 'some', 'on')),
  percent integer not null default 0 check (percent between 0 and 100),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null
);

alter table public.feature_flags enable row level security;
revoke all on public.feature_flags from public, anon, authenticated;

-- Every flag for the signed-in account, as {key: true|false}.
create or replace function public.my_flags()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  admin boolean;
  active boolean;
begin
  if uid is null then
    return '{}'::jsonb;
  end if;
  admin := public.is_admin();
  -- A suspended or removed member gets only what everybody has.
  active := not exists (select 1 from public.members m where m.id = uid and m.status <> 'active');
  return coalesce((
    select jsonb_object_agg(f.key, case f.state
             when 'on' then true
             when 'off' then false
             when 'admins' then admin
             else admin or (active
               and ((hashtext(uid::text || ':flag:' || f.key)::bigint % 100) + 100) % 100 < f.percent)
           end)
      from public.feature_flags f
  ), '{}'::jsonb);
end;
$$;

revoke all on function public.my_flags() from public, anon;
grant execute on function public.my_flags() to authenticated;

create or replace function public.admin_flags()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'key', f.key, 'state', f.state, 'percent', f.percent, 'updatedAt', f.updated_at,
             'updatedBy', (select m.display_name from public.members m where m.id = f.updated_by)
           ) order by f.key)
      from public.feature_flags f
  ), '[]'::jsonb);
end;
$$;

create or replace function public.admin_flag_set(p_key text, p_state text, p_percent integer default 0)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  insert into public.feature_flags (key, state, percent, updated_at, updated_by)
  values (p_key, p_state, case when p_state = 'some' then p_percent else 0 end, now(), auth.uid())
  on conflict (key) do update
     set state = excluded.state, percent = excluded.percent,
         updated_at = excluded.updated_at, updated_by = excluded.updated_by;
end;
$$;

revoke all on function public.admin_flags() from public, anon;
revoke all on function public.admin_flag_set(text, text, integer) from public, anon;
grant execute on function public.admin_flags() to authenticated;
grant execute on function public.admin_flag_set(text, text, integer) to authenticated;
