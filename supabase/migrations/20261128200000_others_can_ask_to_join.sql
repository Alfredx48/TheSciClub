-- ============================================================================
-- An invite-only or group event can let other members see it and ask to join
-- ============================================================================
-- The owner, 2026-11-28 (BIAC's rowing needs experience first): a switch on
-- Invite only and Chosen groups, "Others can ask to join". With it on, every
-- member sees the event as a club event is seen, in Events, on its
-- organization's page and the map, title, time, place and description, but
-- not who is going and not its chat, and in place of Going they have Ask to
-- join (20261127120000). Approve invites them to the event, this date and
-- every later one, never into the group chat. With it off nothing changes.
-- Signed out, nobody sees it, as before.
--
-- can_see_event stays "a guest": answering, the guest list, the chat.
-- can_browse_event is a guest, or a member who may ask: the events table,
-- the lists near you and on the map, and its photographs.
--
-- An Invite only event open to asks may start with nobody invited. On a group
-- event the people let in on asking are its invitees, and saving who sees it
-- keeps them.
--
-- set_event_visibility gains p_open_to_asks, null keeping what is saved, so an
-- older copy of the iPhone app still saves who sees it and leaves the switch.
--
-- Undo: supabase/undo/20261128200000.sql.
-- Probe: supabase/tests/others-can-ask-to-join.sql.
-- ============================================================================

alter table public.events add column open_to_asks boolean not null default false;
comment on column public.events.open_to_asks is
  'On an invite-only or group event, other members see it and may ask to join (20261128200000). Set through set_event_visibility.';
grant select (open_to_asks) on public.events to anon, authenticated;

-- A guest, or a member who may ask to join it.
create function public.can_browse_event(event uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.can_see_event(event) or (public.is_member() and exists (
    select 1 from public.events e
     where e.id = event
       and e.open_to_asks
       and e.audience in ('people', 'groups')
       and (e.added_by is null or not public.members_blocked(e.added_by, auth.uid()))
  ));
$$;

revoke all on function public.can_browse_event(uuid) from public, anon;
grant execute on function public.can_browse_event(uuid) to authenticated;

drop policy "members read the events they can see" on public.events;
create policy "members read the events they can see" on public.events
  for select to authenticated
  using ((select public.is_member()) and (audience in ('public', 'club') or public.can_browse_event(id)));

-- ---------------------------------------------- the lists, map and photos
-- 20261103080000's and the photographs' (20261106050000), with can_browse_event.
CREATE OR REPLACE FUNCTION private.visible_event_places(p_past boolean)
 RETURNS TABLE(id uuid, latitude double precision, longitude double precision, exact boolean, state text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with placed as (
    select e.id, e.state,
      e.location_precision = 'exact' and e.state is not null
        and e.latitude is not null and e.longitude is not null
        and e.geocoded_location = public.geocode_key(e.location, e.city, e.state)
        and coalesce(private.miles_from_middle(e.latitude, e.longitude, e.city, e.state) <= 25, true) as exact,
      e.latitude, e.longitude,
      case when nullif(btrim(e.city), '') is not null then point(c.longitude, c.latitude)
           else point(s.longitude, s.latitude) end as middle
    from public.events e
    left join private.city_middles c
      on c.city_key = lower(btrim(e.city)) and c.state = e.state
    -- Its organization's main place, confirmed from its site; never the
    -- directory's free-text city.
    left join public.organization_places eo
      on eo.organization_id = e.organization_id and eo.position = 0
    left join private.city_middles s
      on s.city_key = lower(btrim(eo.city)) and s.state = eo.state
     and (e.state is null or e.state = eo.state)
    where (select public.is_member())
      and (e.audience in ('public', 'club') or public.can_browse_event(e.id))
      and e.event_format is distinct from 'online'
      and case when p_past then e.start_time >= now() - interval '1 year'
               else coalesce(e.end_time, e.start_time + case when e.all_day then interval '1 day' else interval '0' end)
                    >= now() - interval '1 hour' end
  )
  select p.id,
    round((case when p.exact then p.latitude else p.middle[1] end)::numeric, 5)::double precision,
    round((case when p.exact then p.longitude else p.middle[0] end)::numeric, 5)::double precision,
    coalesce(p.exact, false),
    p.state
  from placed p;
$function$

;
CREATE OR REPLACE FUNCTION public.events_within_miles(miles integer)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with home as (
    select p.latitude, p.longitude, m.state
    from public.members m
    join private.city_middles p
      on p.city_key = lower(btrim(m.city)) and p.state = m.state
    where m.id = (select auth.uid())
      and (select public.is_member())
  ),
  online as (
    select e.id, s.latitude, s.longitude, null::text as state
    from public.events e
    left join public.organization_places eo
      on eo.organization_id = e.organization_id and eo.position = 0
    left join private.city_middles s
      on s.city_key = lower(btrim(eo.city)) and s.state = eo.state
    where (select public.is_member())
      and (e.audience in ('public', 'club') or public.can_browse_event(e.id))
      and e.event_format = 'online'
      and e.start_time >= now() - interval '1 year'
  ),
  placed as (
    select v.id, v.latitude, v.longitude, v.state from private.visible_event_places(true) v
    union all
    select o.id, o.latitude, o.longitude, o.state from online o
  )
  select case when exists (select 1 from home) then coalesce((
    select array_agg(e.id)
    from home h
    cross join placed e
    -- An online event with no place has no state, so it is in range anywhere.
    where case when e.latitude is null then e.state is null or e.state = h.state
      -- Clamped, so a miles of 0 or a million asks nothing new.
      else 3958.8 * acos(greatest(-1, least(1,
            cos(radians(h.latitude)) * cos(radians(e.latitude))
              * cos(radians(e.longitude) - radians(h.longitude))
            + sin(radians(h.latitude)) * sin(radians(e.latitude))
          ))) <= least(greatest(miles, 1), 500) end
  ), '{}'::uuid[]) end;
$function$

;
CREATE OR REPLACE FUNCTION public.events_within_miles_of(miles integer, p_latitude double precision, p_longitude double precision, p_state text DEFAULT NULL::text)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with home as (
    select p_latitude as latitude, p_longitude as longitude, p_state as state
    where (select public.is_member())
      and p_latitude between -90 and 90
      and p_longitude between -180 and 180
  ),
  online as (
    select e.id, s.latitude, s.longitude, null::text as state
    from public.events e
    left join public.organization_places eo
      on eo.organization_id = e.organization_id and eo.position = 0
    left join private.city_middles s
      on s.city_key = lower(btrim(eo.city)) and s.state = eo.state
    where (select public.is_member())
      and (e.audience in ('public', 'club') or public.can_browse_event(e.id))
      and e.event_format = 'online'
      and e.start_time >= now() - interval '1 year'
  ),
  placed as (
    select v.id, v.latitude, v.longitude, v.state from private.visible_event_places(true) v
    union all
    select o.id, o.latitude, o.longitude, o.state from online o
  )
  select case when exists (select 1 from home) then coalesce((
    select array_agg(e.id)
    from home h
    cross join placed e
    where case when e.latitude is null then e.state is null or e.state = h.state
      else 3958.8 * acos(greatest(-1, least(1,
            cos(radians(h.latitude)) * cos(radians(e.latitude))
              * cos(radians(e.longitude) - radians(h.longitude))
            + sin(radians(h.latitude)) * sin(radians(e.latitude))
          ))) <= least(greatest(miles, 1), 500) end
  ), '{}'::uuid[]) end;
$function$

;
CREATE OR REPLACE FUNCTION public.event_photo_is_mine_to_see(object_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select object_name not like 'events/%'
    or exists (
      select 1 from public.events e
       where e.id::text = split_part(object_name, '/', 2)
         and (e.photo_path = object_name
              or e.more_photos @> jsonb_build_array(jsonb_build_object('path', object_name)))
         and public.can_browse_event(e.id)
    )
    or exists (
      select 1 from public.events e
       where (e.photo_path = object_name
              or e.more_photos @> jsonb_build_array(jsonb_build_object('path', object_name)))
         and public.can_browse_event(e.id)
    )
    or not exists (
      select 1 from public.events e
       where e.photo_path = object_name
          or e.more_photos @> jsonb_build_array(jsonb_build_object('path', object_name))
    );
$function$

;

-- ---------------------------------------- let in on asking, on a group event
-- 20261107150000's, with an invitee seeing a group event too.
CREATE OR REPLACE FUNCTION private.member_sees_event(p_member uuid, p_event uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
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
$function$

;

-- A later date of a series takes the switch with its audience (20261106030000).
create or replace function private.event_takes_its_series_audience()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  before_it uuid;
begin
  if new.series_id is null then
    return new;
  end if;
  select e.id into before_it from public.events e
   where e.series_id = new.series_id and e.id <> new.id
   order by e.start_time desc limit 1;
  if before_it is null then
    return new;
  end if;
  update public.events
     set audience = (select audience from public.events where id = before_it),
         open_to_asks = (select open_to_asks from public.events where id = before_it)
   where id = new.id;
  insert into public.event_audience_groups (event_id, thread_id)
  select new.id, g.thread_id from public.event_audience_groups g where g.event_id = before_it
  on conflict do nothing;
  insert into public.event_audience_organizations (event_id, organization_id)
  select new.id, a.organization_id from public.event_audience_organizations a
   where a.event_id = before_it
  on conflict do nothing;
  insert into public.event_invitees (event_id, member_id, invited_by)
  select new.id, i.member_id, i.invited_by from public.event_invitees i
   where i.event_id = before_it
  on conflict do nothing;
  return new;
end;
$function$;

-- --------------------------------------------------------- saving who sees it
-- 20261106030000's, with the switch.
drop function public.set_event_visibility(uuid, text, uuid[], uuid[], uuid[]);
CREATE FUNCTION public.set_event_visibility(p_event uuid, p_audience text, p_groups uuid[] DEFAULT '{}'::uuid[], p_organizations uuid[] DEFAULT '{}'::uuid[], p_people uuid[] DEFAULT '{}'::uuid[], p_open_to_asks boolean DEFAULT NULL::boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := auth.uid();
  target public.events%rowtype;
  groups uuid[] := '{}';
  orgs uuid[] := '{}';
  people uuid[] := '{}';
  bad uuid;
  dates uuid[];
  fresh uuid[] := '{}';
  batch timestamptz := clock_timestamp();
  asks boolean;
begin
  select * into target from public.events e where e.id = p_event;
  if not found or not private.may_set_visibility(p_event) then
    raise exception 'You cannot change who sees this event.' using errcode = '42501';
  end if;
  -- Null keeps it: an older copy of the app does not send it.
  asks := coalesce(p_open_to_asks, target.open_to_asks);
  if p_audience is null or p_audience not in ('club', 'followers', 'groups', 'organizations', 'people') then
    raise exception 'Choose who can see the event.' using errcode = '22023';
  end if;
  if p_audience = 'followers' and target.organization_id is null then
    raise exception 'Only an organization''s event can be for its members.' using errcode = '22023';
  end if;

  if p_audience = 'groups' then
    select coalesce(array_agg(distinct g), '{}') into groups
      from unnest(coalesce(p_groups, '{}')) g where g is not null;
    if cardinality(groups) = 0 then
      raise exception 'Choose at least one group.' using errcode = '22023';
    end if;
    select g into bad from unnest(groups) g
     where not exists (
       select 1 from public.chat_threads t
        where t.id = g and t.kind = 'group'
          and (public.is_admin() or exists (
                select 1 from public.chat_thread_members m
                 where m.thread_id = t.id and m.member_id = me))
     ) limit 1;
    if bad is not null then
      raise exception 'One of those groups is not yours to choose.' using errcode = '42501';
    end if;
  elsif p_audience = 'organizations' then
    select coalesce(array_agg(distinct o), '{}') into orgs
      from unnest(coalesce(p_organizations, '{}')) o where o is not null;
    if cardinality(orgs) = 0 then
      raise exception 'Choose at least one organization.' using errcode = '22023';
    end if;
    if cardinality(orgs) > 20 then
      raise exception 'Choose 20 organizations at most.' using errcode = '22023';
    end if;
    select o into bad from unnest(orgs) o
     where not exists (
       select 1 from public.organizations x
        where x.id = o and x.removed_at is null
          and (public.is_admin() or public.speaks_for(x.id))
     ) limit 1;
    if bad is not null then
      raise exception 'You can choose only organizations you are an org admin of.' using errcode = '42501';
    end if;
  elsif p_audience = 'people' then
    select coalesce(array_agg(distinct p), '{}') into people
      from unnest(coalesce(p_people, '{}')) p where p is not null and p <> me;
    -- Open to asks, it can start with nobody invited.
    if cardinality(people) = 0 and not asks then
      raise exception 'Choose at least one person to invite.' using errcode = '22023';
    end if;
    if cardinality(people) > 500 then
      raise exception 'Invite 500 people at most.' using errcode = '22023';
    end if;
    select p into bad from unnest(people) p
     where not exists (select 1 from public.members m where m.id = p and m.status = 'active')
        or public.members_blocked(me, p)
     limit 1;
    if bad is not null then
      raise exception 'One of those members cannot be invited.' using errcode = 'P0002';
    end if;
  end if;

  -- This date, and in a series every later one.
  select coalesce(array_agg(e.id), '{}') into dates
    from public.events e
   where e.id = target.id
      or (target.series_id is not null and e.series_id = target.series_id
          and e.start_time >= target.start_time);

  select coalesce(array_agg(p), '{}') into fresh
    from unnest(people) p
   where not exists (select 1 from public.event_invitees i
                      where i.event_id = target.id and i.member_id = p);

  update public.events e
     set audience = p_audience,
         open_to_asks = asks and p_audience in ('people', 'groups'),
         updated_at = now()
   where e.id = any (dates);

  delete from public.event_audience_groups g where g.event_id = any (dates);
  insert into public.event_audience_groups (event_id, thread_id)
  select d, g from unnest(dates) d cross join unnest(groups) g;

  delete from public.event_audience_organizations a where a.event_id = any (dates);
  insert into public.event_audience_organizations (event_id, organization_id)
  select d, o from unnest(dates) d cross join unnest(orgs) o;

  -- On a group event, whoever an organizer let in on asking stays in.
  delete from public.event_invitees i
   where i.event_id = any (dates) and i.member_id <> all (people)
     and not (p_audience = 'groups' and exists (
       select 1 from public.event_join_requests r
         join public.events a on a.id = r.event_id
        where r.member_id = i.member_id and r.approved
          and (a.id = target.id
               or (target.series_id is not null and a.series_id = target.series_id))));
  insert into public.event_invitees (event_id, member_id, invited_by)
  select d, p, me from unnest(dates) d cross join unnest(people) p
  on conflict (event_id, member_id) do nothing;

  -- Tell whoever is newly invited, as an org admin's notice does
  -- (20261103000000): "<org> invited you to <event>".
  if cardinality(fresh) > 0 and coalesce(target.end_time, target.start_time) > now() then
    if target.organization_id is not null then
      insert into public.event_member_notices as x
        (event_id, member_id, organization_id, first_sent_at, last_sent_at)
      select target.id, f, target.organization_id, batch, batch from unnest(fresh) f
      on conflict (event_id, member_id)
      do update set last_sent_at = excluded.last_sent_at, sends = x.sends + 1;
    end if;
    insert into public.notifications as n
      (member_id, kind, tag, actor_id, event_id, organization_id, detail, created_at)
    select f, 'event_notice', 'notice:' || target.id::text, me, target.id,
           target.organization_id, null, batch
      from unnest(fresh) f
    on conflict (member_id, tag) where read_at is null
    do update set created_at = excluded.created_at, actor_id = excluded.actor_id,
                  detail = null, seen_at = null;
    perform public.push_notify_send(
      'event_notice', jsonb_build_object('event_id', target.id, 'batch', batch));
  end if;

  return cardinality(fresh);
end;
$function$;

revoke all on function public.set_event_visibility(uuid, text, uuid[], uuid[], uuid[], boolean) from public, anon;
grant execute on function public.set_event_visibility(uuid, text, uuid[], uuid[], uuid[], boolean) to authenticated;

-- ------------------------------------------------------------------- asking
-- 20261127120000's, a group event too when it is open to asks.
create or replace function public.ask_to_join_event(p_event uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  target public.events%rowtype;
  batch timestamptz := clock_timestamp();
  told integer;
begin
  if me is null or not public.is_active_member() then
    raise exception 'Only a member can ask to join.' using errcode = '42501';
  end if;
  select * into target from public.events e where e.id = p_event;
  -- As for any event they cannot see, the same answer whether or not it is there.
  if not found
     or not (target.audience = 'people' or (target.audience = 'groups' and target.open_to_asks)) then
    raise exception 'You can ask to join only an invite-only event.' using errcode = '22023';
  end if;
  if public.can_see_event(p_event) then
    return 'invited';
  end if;
  if coalesce(target.end_time, target.start_time) < now() then
    raise exception 'That event is over.' using errcode = '22023';
  end if;
  -- Asked before, answered or not: the same answer, and nobody is told again.
  if exists (select 1 from public.event_join_requests r where r.event_id = p_event and r.member_id = me) then
    return 'asked';
  end if;
  if (select count(*) from public.event_join_requests r
       where r.member_id = me and r.asked_at > now() - interval '1 day') >= 20 then
    raise exception 'You have asked to join a lot of events today. Try again tomorrow.' using errcode = 'P0001';
  end if;

  insert into public.event_join_requests (event_id, member_id) values (p_event, me);

  insert into public.notifications as n
    (member_id, kind, tag, actor_id, event_id, count, created_at)
  select o.member_id, 'event_join_request', 'event_join:' || p_event::text, me, p_event, 1, batch
    from (
      select r.member_id from public.organization_representatives r
       where target.organization_id is not null and r.organization_id = target.organization_id
      union
      select target.added_by where target.organization_id is null and target.added_by is not null
    ) o
    join public.members m on m.id = o.member_id and m.status = 'active'
   where o.member_id <> me
     and not public.members_blocked(o.member_id, me)
  on conflict (member_id, tag) where read_at is null
  do update set count = n.count + 1,
                actor_id = excluded.actor_id,
                created_at = excluded.created_at,
                seen_at = null;
  get diagnostics told = row_count;

  if told > 0 then
    perform public.push_notify_send('event_join_request', jsonb_build_object('batch', batch));
  end if;
  return 'asked';
end;
$$;
