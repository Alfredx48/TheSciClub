-- Errors members saw (kind 'shown' in public.app_errors, 20261204190000),
-- counted for each screen they appeared on (the owner, 2026-12-04: "Let's
-- please log them with the screen they appear on"). admin_app_errors puts
-- alike crashes together whatever the screen; this keeps the screens apart.
-- Never who: the rows hold no member.

create function public.admin_shown_errors(p_days integer default 7)
returns table (message text, source text, screen text, times bigint, devices text[],
               app_versions text[], first_at timestamptz, last_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only administrators read the app''s errors.' using errcode = '42501';
  end if;
  return query
    select e.message, e.source, e.screen, count(*),
           array_agg(distinct e.device) filter (where e.device is not null),
           (array_agg(distinct e.app_version) filter (where e.app_version is not null))[1:5],
           min(e.at), max(e.at)
      from public.app_errors e
     where e.kind = 'shown'
       and e.at > now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 90))
     group by e.message, e.source, e.screen
     order by max(e.at) desc
     limit 200;
end;
$$;
revoke all on function public.admin_shown_errors(integer) from public, anon;
grant execute on function public.admin_shown_errors(integer) to authenticated;
