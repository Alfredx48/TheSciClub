-- Both phone charts cover the same period. Keep the original single-metric
-- reader for existing builds, and use the same access check and time buckets.
create or replace function public.admin_page_speed_trends(days integer DEFAULT 7)
 RETURNS TABLE(metric text, bucket timestamp with time zone, loads bigint, p50_ms integer, p90_ms integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  span integer := least(greatest(coalesce(days, 7), 1), 30);
  unit text := case when least(greatest(coalesce(days, 7), 1), 30) = 1 then 'hour' else 'day' end;
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators see page speed.' using errcode = '42501';
  end if;

  return query
    select s.metric, date_trunc(unit, s.created_at, 'America/Los_Angeles'),
           count(*),
           (percentile_cont(0.5) within group (order by s.ms))::integer,
           (percentile_cont(0.9) within group (order by s.ms))::integer
      from public.page_speed_samples s
     where s.kind = 'load' and s.metric in ('first-paint','cards-after-tap')
       and s.created_at > now() - make_interval(days => span)
     group by 1,2
     order by 1,2;
end;
$function$;
revoke all on function public.admin_page_speed_trends(integer) from public, anon;
grant execute on function public.admin_page_speed_trends(integer) to authenticated;
