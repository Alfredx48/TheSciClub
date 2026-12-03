-- ============================================================================
-- Who may see an event, asked faster (the owner, 2026-12-03)
-- ============================================================================
-- can_see_event decides every private event in every list. It calls
-- private.member_sees_event, is_member, is_admin and speaks_for, all SQL
-- functions, and Postgres plans a SQL function called from inside another
-- again on every call: about 2 ms an event. PL/pgSQL keeps its plans for the
-- session. The same bodies, only the language changes.
--
-- On the test project, an Events list as a member: 364 ms before, 47 ms
-- after; events_to_ask 204 ms, 29 ms. Changing can_see_event and
-- can_browse_event too gained nothing.
--
-- Undo: supabase/undo/20261203210000.sql. Probes: others-can-ask-to-join.sql,
-- suspended-reads-nothing.sql, private-events.sql, event-cohosts.sql and
-- admin-is-protected.sql print the same before and after.
-- ============================================================================

CREATE OR REPLACE FUNCTION private.member_sees_event(p_member uuid, p_event uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return exists (
    select 1 from public.events e
     where e.id = p_event
       and (
         e.audience in ('public', 'club')
         or e.added_by = p_member
         or exists (
           select 1 from public.organization_representatives r
            where r.organization_id = e.organization_id and r.member_id = p_member
         )
         -- A co-host's org admins (the owner, 2026-11-07).
         or exists (
           select 1 from public.event_cohosts c
             join public.organization_representatives r
               on r.organization_id = c.organization_id and r.member_id = p_member
            where c.event_id = e.id
         )
         or (
           e.audience = 'followers'
           and (
             exists (
               select 1 from public.organization_follows f
                where f.organization_id = e.organization_id and f.member_id = p_member
             )
             or exists (
               select 1 from public.organization_members om
                where om.organization_id = e.organization_id and om.member_id = p_member
                  and om.left_at is null and om.denied_at is null
             )
           )
         )
         or (
           e.audience = 'groups'
           and exists (
             select 1 from public.event_audience_groups g
               join public.chat_thread_members t
                 on t.thread_id = g.thread_id and t.member_id = p_member
              where g.event_id = e.id
           )
         )
         or (
           e.audience = 'organizations'
           and exists (
             select 1 from public.event_audience_organizations a
              where a.event_id = e.id
                and (
                  exists (select 1 from public.organization_follows f
                           where f.organization_id = a.organization_id and f.member_id = p_member)
                  or exists (select 1 from public.organization_members om
                              where om.organization_id = a.organization_id and om.member_id = p_member
                                and om.left_at is null and om.denied_at is null)
                  or exists (select 1 from public.organization_representatives r
                              where r.organization_id = a.organization_id and r.member_id = p_member)
                )
           )
         )
         or (
           e.audience in ('people', 'groups')
           and exists (
             select 1 from public.event_invitees i
              where i.event_id = e.id and i.member_id = p_member
           )
         )
       )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.is_member()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return exists (
    select 1 from public.members
    where id = auth.uid() and status = 'active'
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  return exists (
    select 1 from public.members
    where id = auth.uid() and is_admin and status = 'active'
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.speaks_for(organization uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return exists (
    select 1 from public.organization_representatives r
    join public.members m on m.id = r.member_id and m.status = 'active'
    join public.organizations o on o.id = r.organization_id and o.removed_at is null
    where r.organization_id = organization and r.member_id = auth.uid()
  );
end;
$function$;
