-- A shared, private cache for the change log. Read access is still checked
-- on every call. Keep one total per endpoint / six hours, updated in batches
-- from the hourly log summarizer, never in a member's request transaction.
create table private.request_counts_6h (
  bucket timestamptz not null,
  endpoint text not null,
  requests bigint not null,
  samples bigint not null,
  primary key (bucket,endpoint)
);
alter table private.request_counts_6h enable row level security;
revoke all on private.request_counts_6h from public,anon,authenticated;

create function private.update_request_counts_6h() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='TRUNCATE' then
    truncate private.request_counts_6h;
    return null;
  end if;
  -- Transition tables let a repeated three-hour upsert skip unchanged
  -- totals. Apply deltas atomically even if two summaries overlap.
  if tg_op='INSERT' then
    insert into private.request_counts_6h as c (bucket,endpoint,requests,samples)
      select date_bin('6 hours',bucket,timestamptz '2000-01-01 00:00+00'),endpoint,
             sum(requests),count(*) from added group by 1,2 order by 1,2
    on conflict (bucket,endpoint) do update
      set requests=c.requests+excluded.requests,samples=c.samples+excluded.samples;
  elsif tg_op='DELETE' then
    update private.request_counts_6h c
      set requests=c.requests-d.n,samples=c.samples-d.samples
      from (select date_bin('6 hours',bucket,timestamptz '2000-01-01 00:00+00') as start_at,
                   endpoint,sum(requests) n,count(*) samples from removed group by 1,2) d
      where c.bucket=d.start_at and c.endpoint=d.endpoint;
  else
    with delta as (
      select date_bin('6 hours',bucket,timestamptz '2000-01-01 00:00+00') as start_at,
             endpoint, requests::bigint as n, 1 as samples from added
      union all
      select date_bin('6 hours',bucket,timestamptz '2000-01-01 00:00+00'),
             endpoint, -requests::bigint, -1 from removed
    )
    insert into private.request_counts_6h as c (bucket,endpoint,requests,samples)
      select start_at,endpoint,sum(n),sum(samples)
      from delta group by 1,2 having sum(n)<>0 or sum(samples)<>0 order by 1,2
    on conflict (bucket,endpoint) do update
      set requests=c.requests+excluded.requests,samples=c.samples+excluded.samples;
  end if;
  if tg_op in ('DELETE','UPDATE') then
    delete from private.request_counts_6h c using (
      select distinct date_bin('6 hours',bucket,timestamptz '2000-01-01 00:00+00') as start_at,
                      endpoint from removed
    ) d where c.bucket=d.start_at and c.endpoint=d.endpoint and c.samples=0;
  end if;
  return null;
end $$;
revoke all on function private.update_request_counts_6h() from public,anon,authenticated;

-- In a DO block because the Supabase CLI applies a file without BEGIN, where a
-- bare LOCK TABLE is refused; the lock still lasts until the file commits.
do $$ begin
  lock table public.request_log_5min in share row exclusive mode;
end $$;
insert into private.request_counts_6h
  select date_bin('6 hours',bucket,timestamptz '2000-01-01 00:00+00'),endpoint,
         sum(requests),count(*) from public.request_log_5min group by 1,2;
create trigger request_counts_on_insert after insert on public.request_log_5min
  referencing new table as added for each statement execute function private.update_request_counts_6h();
create trigger request_counts_on_update after update on public.request_log_5min
  referencing old table as removed new table as added for each statement execute function private.update_request_counts_6h();
create trigger request_counts_on_delete after delete on public.request_log_5min
  referencing old table as removed for each statement execute function private.update_request_counts_6h();
create trigger request_counts_on_truncate after truncate on public.request_log_5min
  for each statement execute function private.update_request_counts_6h();

create or replace function public.admin_request_counts(p_days integer DEFAULT 21)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET timezone TO 'UTC'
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
             r.requests as n
        from private.request_counts_6h r
       where r.bucket >= t0 and r.bucket < t1 + interval '6 hours'

    ),
    totals as (select slot,sum(n) as n from b group by slot),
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
        select jsonb_agg(coalesce(t.n, 0) order by s.slot)
          from generate_series(0, slots) as s(slot) left join totals t on t.slot=s.slot),
      'endpoints', coalesce((select jsonb_object_agg(endpoint, counts) from series), '{}'::jsonb))
  );
end;
$function$
;
