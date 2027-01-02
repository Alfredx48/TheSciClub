-- Undo 20261225040000_who_is_coming_and_going_counts_once.sql: the function as it was.

CREATE OR REPLACE FUNCTION public.admin_club_lifecycle()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  zone constant text := 'America/Los_Angeles';
  this_week date := date_trunc('week', now() at time zone zone)::date;
  first_week date := this_week - 8 * 7;
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;

  return (
    with
    people as (
      select m.id, (m.created_at at time zone zone)::date as joined
        from public.members m where m.type <> 'organization'
    ),
    active as (
      select distinct a.who, date_trunc('week', a.at at time zone zone)::date as week
        from public.experiment_activity() a
        join people p on p.id = a.who
       where a.at >= (first_week::timestamp at time zone zone)
    ),
    weeks as (
      select w::date as week from generate_series(first_week + 7, this_week, interval '1 week') w
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'week', w.week,
             'new', (select count(*) from people p where p.joined >= w.week and p.joined < w.week + 7),
             'returning', (
               select count(*) from active a
                 join people p on p.id = a.who and p.joined < w.week
                where a.week = w.week
                  and exists (select 1 from active b where b.who = a.who and b.week = w.week - 7)),
             'back', (
               select count(*) from active a
                 join people p on p.id = a.who and p.joined < w.week
                where a.week = w.week
                  and not exists (select 1 from active b where b.who = a.who and b.week = w.week - 7)),
             'quiet', (
               select count(*) from active b
                where b.week = w.week - 7
                  and not exists (select 1 from active a where a.who = b.who and a.week = w.week))
           ) order by w.week), '[]'::jsonb)
      from weeks w
  );
end;
$function$;
