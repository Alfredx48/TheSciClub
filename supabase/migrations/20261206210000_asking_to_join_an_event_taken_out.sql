-- ============================================================================
-- Asking to join an event, taken out (the owner, 2026-12-06)
-- ============================================================================
-- Nobody used it: on live no event was open to asks and no member had ever
-- asked (2026-12-06). Every member paid for it on every Events list: the
-- tags, days, co-hosts and series rules, the map, the lists near you and the
-- photographs all asked can_browse_event, and the app read visible_events()
-- (about 145 ms a list, against about 45 ms for events alone).
--
-- Gone: the "Others can ask to join" switch (20261128200000), Ask to join on
-- an invite-only event (20261127120000), events_to_ask (20261201160000),
-- visible_events' union and can_browse_series (20261203200000). Each piece is
-- put back as it was before them, with what came later kept: the four rules
-- still check a public or club event first (20261203200000), and
-- member_sees_event stays PL/pgSQL (20261203235000).
--
-- Kept for the iPhone app until the next store build (1.7.0 and 1.8.0 call
-- them): the open_to_asks column, held false; set_event_visibility's
-- p_open_to_asks, ignored; visible_events(), now events alone (through
-- events_for_older_apps); and three stand-ins that ask nothing:
-- ask_to_join_event refuses, my_event_join_request and
-- event_join_requests_for answer nothing.
--
-- The 'event_join_request' kind stays in notifications_kind_check and
-- my_notifications: nothing makes one now, and both are rewritten by work
-- still on tests (20261204000000).
--
-- Undo: supabase/undo/20261206210000.sql.
-- ============================================================================

-- --------------------------------------------- reads for older iPhone apps
drop function public.visible_events();
drop view public.events_to_ask;

-- events alone, with its policy (security_invoker), in the columns iPhone
-- 1.8.0 asks for; through a view so its embeds still find events' keys and a
-- column added to events later does not change it. Plain SQL, inlined.
create view public.events_for_older_apps with (security_invoker = true) as
select e.id, e.short_link, e.title, e.description, e.description_html, e.detail_summary,
       e.start_time, e.end_time, e.location, e.city, e.url, e.registration_url,
       e.event_format, e.organization_id, e.host_name, e.feed_id, e.series_id,
       e.photo_path, e.photo_alt, e.more_photos, e.timezone, e.all_day, e.state,
       e.audience, e.admin_override, e.feed_values, e.meeting_url,
       e.postal_code, e.cancelled_at, e.open_to_asks, e.access_details,
       e.location_precision, e.created_at, e.updated_at
  from public.events e;

revoke all on public.events_for_older_apps from public, anon, authenticated;
grant select on public.events_for_older_apps to authenticated;

create function public.visible_events()
returns setof public.events_for_older_apps
language sql
stable
as $$
  select * from public.events_for_older_apps
$$;

comment on view public.events_for_older_apps is
  'events, for visible_events(), which iPhone 1.8.0 reads. Drop both after the next store build. See 20261206210000.';
comment on function public.visible_events() is
  'events alone, for iPhone 1.8.0. Drop after the next store build. See 20261206210000.';

revoke all on function public.visible_events() from public, anon;
grant execute on function public.visible_events() to authenticated;

-- ---------------------------------------------------------- the four rules
-- 20261203200000's, with can_see_event: a guest.
create function private.can_see_series(series uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select public.is_member() and exists (
    select 1 from public.events e
     where e.series_id = series
       and (e.audience in ('public', 'club') or public.can_see_event(e.id))
  );
$$;

revoke all on function private.can_see_series(uuid) from public, anon;
grant execute on function private.can_see_series(uuid) to authenticated;

drop policy "members read the tags of events they can see" on public.event_tags;
create policy "members read the tags of events they can see" on public.event_tags
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.id = event_tags.event_id and e.audience in ('public', 'club'))
    or public.can_see_event(event_tags.event_id)));

drop policy "members read the days of the events they can see" on public.event_days;
create policy "members read the days of the events they can see" on public.event_days
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.id = event_days.event_id and e.audience in ('public', 'club'))
    or public.can_see_event(event_days.event_id)));

drop policy "members read the co-hosts of events they can see" on public.event_cohosts;
create policy "members read the co-hosts of events they can see" on public.event_cohosts
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.id = event_cohosts.event_id and e.audience in ('public', 'club'))
    or public.can_see_event(event_cohosts.event_id)));

drop policy "members read the series of events they can see" on public.event_series;
create policy "members read the series of events they can see" on public.event_series
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.series_id = event_series.id and e.audience in ('public', 'club'))
    or private.can_see_series(event_series.id)));

drop function private.can_browse_series(uuid);

-- ---------------------------------------------- the lists, map and photos
-- As before 20261128200000: can_see_event.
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
      and (e.audience in ('public', 'club') or public.can_see_event(e.id))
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
$function$;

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
      and (e.audience in ('public', 'club') or public.can_see_event(e.id))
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
$function$;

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
      and (e.audience in ('public', 'club') or public.can_see_event(e.id))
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
$function$;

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
         and public.can_see_event(e.id)
    )
    or exists (
      select 1 from public.events e
       where (e.photo_path = object_name
              or e.more_photos @> jsonb_build_array(jsonb_build_object('path', object_name)))
         and public.can_see_event(e.id)
    )
    or not exists (
      select 1 from public.events e
       where e.photo_path = object_name
          or e.more_photos @> jsonb_build_array(jsonb_build_object('path', object_name))
    );
$function$;

drop function public.can_browse_event(uuid);

-- ------------------------------------- an invitee sees an invite-only event
-- 20261203235000's, with an invitee seeing an invite-only event only, as
-- before 20261128200000.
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
           e.audience = 'people'
           and exists (
             select 1 from public.event_invitees i
              where i.event_id = e.id and i.member_id = p_member
           )
         )
       )
  );
end;
$function$;


-- A later date of a series takes its audience, as before 20261128200000.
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
  update public.events set audience = (select audience from public.events where id = before_it)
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


-- ------------------------------------------------------- saving who sees it
-- 20261106030000's. p_open_to_asks stays, ignored: iPhone 1.7.0 and 1.8.0 send it.
drop function public.set_event_visibility(uuid, text, uuid[], uuid[], uuid[], boolean);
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
begin
  select * into target from public.events e where e.id = p_event;
  if not found or not private.may_set_visibility(p_event) then
    raise exception 'You cannot change who sees this event.' using errcode = '42501';
  end if;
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
    if cardinality(people) = 0 then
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

  update public.events e set audience = p_audience, updated_at = now()
   where e.id = any (dates);

  delete from public.event_audience_groups g where g.event_id = any (dates);
  insert into public.event_audience_groups (event_id, thread_id)
  select d, g from unnest(dates) d cross join unnest(groups) g;

  delete from public.event_audience_organizations a where a.event_id = any (dates);
  insert into public.event_audience_organizations (event_id, organization_id)
  select d, o from unnest(dates) d cross join unnest(orgs) o;

  delete from public.event_invitees i
   where i.event_id = any (dates) and i.member_id <> all (people);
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

-- ------------------------------------------------- a group event's own link
-- As before 20261201160000: no event is open to asks, so nothing is left out.
CREATE OR REPLACE FUNCTION public.public_event(event uuid)
 RETURNS TABLE(id uuid, title text, description text, description_html text, start_time timestamp with time zone, end_time timestamp with time zone, all_day boolean, timezone text, location text, city text, state text, event_format text, url text, registration_url text, photo_path text, photo_alt text, more_photos jsonb, organization_id uuid, organization_name text, organization_short_code text, organization_logo_path text, takes_rsvps boolean, access_details text, cancelled_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select e.id, e.title, e.description, e.description_html, e.start_time, e.end_time,
         e.all_day, e.timezone, e.location, e.city, e.state, e.event_format, e.url,
         e.registration_url, e.photo_path, e.photo_alt, e.more_photos,
         o.id, o.name, o.short_code, o.logo_path,
         e.feed_id is null or coalesce(o.collects_rsvps, false), e.access_details,
         e.cancelled_at
    from public.events e
    left join public.organizations o on o.id = e.organization_id and o.removed_at is null
   where e.id = event
     and (not private.event_link_is_closed(e.audience) or public.can_see_event(e.id));
$function$;


-- ------------------------------------------------------------------- asking
drop function public.answer_event_join_request(uuid, uuid, boolean);

-- Stand-ins for iPhone 1.7.0 and 1.8.0, which show Ask to join. Drop after
-- the next store build.
create or replace function public.ask_to_join_event(p_event uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'Asking to join an event is no longer offered. Ask its organizer to invite you.'
    using errcode = 'P0001';
end;
$$;

create or replace function public.my_event_join_request(p_event uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select null::text;
$$;

drop function public.event_join_requests_for(uuid);
create function public.event_join_requests_for(p_event uuid)
returns table (member_id uuid, name text, username text, photo_path text, asked_at timestamptz)
language sql
stable
set search_path = ''
as $$
  select null::uuid, null::text, null::text, null::text, null::timestamptz where false;
$$;

revoke all on function public.event_join_requests_for(uuid) from public, anon;
grant execute on function public.event_join_requests_for(uuid) to authenticated;

drop table public.event_join_requests;

-- ------------------------------------------------------------------ the push
-- 20261125160000's push_owed and push_level_allows, without the ask.
CREATE OR REPLACE FUNCTION public.push_owed(p_secret text, p_event text, p_key jsonb)
 RETURNS TABLE(endpoint text, p256dh text, auth text, kind text, actor_name text, body text, photo_count integer, subject text, detail text, url text, tag text, badge integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- push_owed_every checks the secret, for both.
  with every_one as (
    select o.* from private.push_owed_every(p_secret, p_event, p_key) o
    union all
    select c.* from private.event_changed_owed(p_event, p_key) c
    union all
    select v.* from private.staff_verified_owed(p_event, p_key) v
  )
  select o.*
    from every_one o
   where private.push_level_allows(
     (select s.member_id from public.push_subscriptions s where s.endpoint = o.endpoint limit 1),
     o.kind, p_event, p_key)
     and private.first_reaction_owed(p_event, p_key);
$function$;


CREATE OR REPLACE FUNCTION private.push_level_allows(p_member uuid, p_kind text, p_event text, p_key jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  chosen text := (select p.level from private.push_levels p where p.member_id = p_member);
begin
  if chosen is null then
    return true;
  end if;

  -- What needs you, at every level.
  if p_event = 'important'
     or p_kind in ('direct', 'mention', 'important', 'invite_request', 'join_request',
                   'organization_request', 'family_link', 'calendar_invite', 'report',
                   'event_starting', 'check_in_reminder', 'event_changed', 'staff_verified') then
    return true;
  end if;

  if chosen = 'balanced' then
    return p_kind not in ('like', 'reaction', 'org_events', 'grant_open', 'blocks_weekly',
                          'profile_reminder', 'invite_joined', 'event_followup');
  end if;

  -- Only what needs me: a group message only when it names them.
  if p_event = 'message' then
    return exists (
      select 1 from public.chat_messages m
       where m.id = (p_key ->> 'id')::uuid
         and private.message_names(m.body, p_member)
    );
  end if;
  return false;
end;
$function$;


drop function private.event_join_request_owed(text, jsonb);

-- Off for good: iPhone 1.7.0 and 1.8.0 show Ask to join when it is on.
update public.events set open_to_asks = false where open_to_asks;
alter table public.events add constraint events_never_open_to_asks check (not open_to_asks);
comment on column public.events.open_to_asks is
  'Always false: asking to join was taken out (20261206210000). Kept because iPhone 1.7.0 and 1.8.0 read it; drop after the next store build.';
