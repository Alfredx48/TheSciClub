-- ============================================================================
-- Request counts for the change log's load estimates
-- ============================================================================
-- The owner, 2026-12-03: put the estimates of how many database requests each
-- change adds on Admin › Change log, for every administrator to see.
--
-- admin_request_counts(p_days): every endpoint's requests in 6-hour stretches
-- over the last p_days days (at most 30), from the 5-minute summaries
-- (request_log_5min). The change log compares an endpoint's share of all
-- requests before and after a change's release, and guesses what a change on
-- its way to live adds from the calls beside its new ones.
--
--   { "from": <first stretch>, "hours": 6,
--     "total": [n, n, ...],
--     "endpoints": { "rpc:x": [n, n, ...], ... } }
--
-- Read only when an administrator opens the change log. Administrators only.
-- Undo: supabase/undo/20261203160000.sql.
-- ============================================================================

create or replace function public.admin_request_counts(p_days integer default 21)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t0 timestamptz;
  t1 timestamptz := date_trunc('hour', now());
  slots integer;
begin
  if not public.is_admin() then
    raise exception 'Only administrators read the request logs.' using errcode = '42501';
  end if;
  slots := greatest(1, least(coalesce(p_days, 21), 30)) * 4;
  -- Stretches start at 0, 6, 12 and 18 o'clock UTC.
  t1 := date_trunc('day', t1) + floor(extract(hour from t1) / 6) * interval '6 hours';
  t0 := t1 - slots * interval '6 hours';

  return (
    with b as (
      select r.endpoint,
             floor(extract(epoch from (r.bucket - t0)) / 21600)::integer as slot,
             sum(r.requests)::bigint as n
        from public.request_log_5min r
       where r.bucket >= t0 and r.bucket < t1 + interval '6 hours'
       group by 1, 2
    ),
    series as (
      select e.endpoint,
             jsonb_agg(coalesce(b.n, 0) order by s.slot) as counts
        from (select distinct endpoint from b) e
       cross join generate_series(0, slots) as s(slot)
        left join b on b.endpoint = e.endpoint and b.slot = s.slot
       group by e.endpoint
    )
    select jsonb_build_object(
      'from', t0,
      'hours', 6,
      'total', (
        select jsonb_agg(coalesce((select sum(b.n) from b where b.slot = s.slot), 0) order by s.slot)
          from generate_series(0, slots) as s(slot)),
      'endpoints', coalesce((select jsonb_object_agg(endpoint, counts) from series), '{}'::jsonb))
  );
end;
$$;

revoke all on function public.admin_request_counts(integer) from public, anon;
grant execute on function public.admin_request_counts(integer) to authenticated;
