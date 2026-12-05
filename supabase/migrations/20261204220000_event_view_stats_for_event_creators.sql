-- ============================================================================
-- An event's creator sees its view counts
-- ============================================================================
-- 20261123130000 let any active member add a personal event (no organization,
-- no feed) and updated may_change_event() so they see the organizer tools on
-- their own event page, including the view count line (event-detail.tsx).
-- event_view_stats() (20261103070000) still checked only is_admin() and
-- speaks_for(organization_id), so opening an event the member created failed
-- with HTTP 403 (42501).
--
-- Adding may_change_event(p_event) aligns event_view_stats() with the page's
-- organizer gate: club admins, the event's organization admins (including on
-- imported org events), and active creators of personal events may read the
-- counts; everyone else is still refused with 42501.
--
-- Probe: supabase/tests/event-view-stats-creators.sql
-- Undo:  supabase/undo/20261204220000.sql
-- ============================================================================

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
    or public.may_change_event(p_event)
    or exists (
      select 1 from public.events e
       where e.id = p_event and e.organization_id is not null and public.speaks_for(e.organization_id)
    )
  ) then
    raise exception 'Only the organizer or an administrator sees how often an event was viewed.' using errcode = '42501';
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
