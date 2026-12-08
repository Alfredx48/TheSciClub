-- Undo 20261208040000_event_view_stats_for_event_creators.sql

create or replace function public.event_view_stats(p_event uuid)
returns table (
  members bigint,
  member_opens bigint,
  public_opens bigint,
  rsvp_clicks bigint,
  interested_clicks bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (
    public.is_admin()
    or exists (
      select 1 from public.events e
       where e.id = p_event and e.organization_id is not null and public.speaks_for(e.organization_id)
    )
  ) then
    raise exception 'Only administrators see how often an event was viewed.' using errcode = '42501';
  end if;

  return query
    select (select count(*) from public.event_member_views v where v.event_id = p_event),
           (select coalesce(sum(v.opens), 0)::bigint from public.event_member_views v where v.event_id = p_event),
           (select coalesce(sum(o.opens), 0)::bigint from public.event_public_opens o where o.event_id = p_event),
           (select coalesce(sum(o.rsvp_clicks), 0)::bigint from public.event_public_opens o where o.event_id = p_event),
           (select coalesce(sum(o.interested_clicks), 0)::bigint from public.event_public_opens o where o.event_id = p_event);
end;
$$;

revoke all on function public.event_view_stats(uuid) from public, anon;
grant execute on function public.event_view_stats(uuid) to authenticated;
