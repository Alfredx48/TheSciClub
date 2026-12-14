create or replace function public.admin_request_counts(p_days integer DEFAULT 21)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t0 timestamptz;
  t1 timestamptz := date_trunc('hour', now());
  slots integer;
begin
  if not public.sees_admin_site() then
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
$function$
;

drop trigger request_counts_on_insert on public.request_log_5min;
drop trigger request_counts_on_update on public.request_log_5min;
drop trigger request_counts_on_delete on public.request_log_5min;
drop trigger request_counts_on_truncate on public.request_log_5min;
drop function private.update_request_counts_6h();
drop table private.request_counts_6h;
