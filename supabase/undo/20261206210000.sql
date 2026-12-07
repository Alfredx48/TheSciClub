-- Undo 20261206210000 (asking to join taken out): puts back asking
-- (20261127120000 and 20261128200000), events_to_ask (20261203200000's) and
-- visible_events' union, and the lists' can_browse_event. Asks made before it
-- are gone with the table it dropped (there were none).

drop function public.visible_events();
drop view public.events_for_older_apps;
drop function public.ask_to_join_event(uuid);
drop function public.my_event_join_request(uuid);
drop function public.event_join_requests_for(uuid);

create table public.event_join_requests (
  event_id uuid not null references public.events (id) on delete cascade,
  member_id uuid not null references public.members (id) on delete cascade,
  asked_at timestamptz not null default now(),
  answered_at timestamptz,
  answered_by uuid references public.members (id) on delete set null,
  approved boolean,
  primary key (event_id, member_id)
);
create index event_join_requests_member_idx on public.event_join_requests (member_id, asked_at);
alter table public.event_join_requests enable row level security;
revoke all on public.event_join_requests from public, anon, authenticated;
comment on table public.event_join_requests is
  'A member asking to join an invite-only event, and its organizer''s answer. Through ask_to_join_event and answer_event_join_request only. See 20261127120000.';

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

revoke all on function public.ask_to_join_event(uuid) from public, anon;
grant execute on function public.ask_to_join_event(uuid) to authenticated;

create function public.my_event_join_request(p_event uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select 'asked'::text from public.event_join_requests r
   where r.event_id = p_event and r.member_id = auth.uid();
$$;

revoke all on function public.my_event_join_request(uuid) from public, anon;
grant execute on function public.my_event_join_request(uuid) to authenticated;

-- ---------------------------------------------------------------- answering
-- The asks not yet answered, for its organizers. Not across a block.
create function public.event_join_requests_for(p_event uuid)
returns table (member_id uuid, name text, username text, photo_path text, asked_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.may_set_visibility(p_event) then
    raise exception 'Only the event''s organizers can see this.' using errcode = '42501';
  end if;
  return query
    select m.id, m.display_name, m.username::text, m.photo_path, r.asked_at
      from public.event_join_requests r
      join public.members m on m.id = r.member_id and m.status = 'active'
     where r.event_id = p_event
       and r.answered_at is null
       and not public.members_blocked(auth.uid(), m.id)
     order by r.asked_at;
end;
$$;

revoke all on function public.event_join_requests_for(uuid) from public, anon;
grant execute on function public.event_join_requests_for(uuid) to authenticated;

-- Approve: invited to this date, and in a series every later one, and told,
-- as set_event_visibility (20261106030000) invites. Decline: nobody is told.
create function public.answer_event_join_request(p_event uuid, p_member uuid, p_approve boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  target public.events%rowtype;
  dates uuid[];
  batch timestamptz := clock_timestamp();
begin
  if me is null or not private.may_set_visibility(p_event) then
    raise exception 'Only the event''s organizers can answer this.' using errcode = '42501';
  end if;
  if p_approve is null then
    raise exception 'Approve or decline.' using errcode = '22023';
  end if;
  update public.event_join_requests r
     set answered_at = now(), answered_by = me, approved = p_approve
   where r.event_id = p_event and r.member_id = p_member and r.answered_at is null;
  if not found then
    raise exception 'That ask was already answered.' using errcode = 'P0002';
  end if;
  -- Its other organizers have nothing left to answer.
  update public.notifications n set read_at = coalesce(n.read_at, now())
   where n.kind = 'event_join_request' and n.event_id = p_event
     and not exists (select 1 from public.event_join_requests r
                      where r.event_id = p_event and r.answered_at is null);
  if not p_approve then
    return;
  end if;

  select * into target from public.events e where e.id = p_event;
  if not exists (select 1 from public.members m where m.id = p_member and m.status = 'active')
     or public.members_blocked(me, p_member) then
    raise exception 'That member cannot be invited.' using errcode = 'P0002';
  end if;

  select coalesce(array_agg(e.id), '{}') into dates
    from public.events e
   where e.id = target.id
      or (target.series_id is not null and e.series_id = target.series_id
          and e.start_time >= target.start_time);
  insert into public.event_invitees (event_id, member_id, invited_by)
  select d, p_member, me from unnest(dates) d
  on conflict (event_id, member_id) do nothing;

  if target.organization_id is not null then
    insert into public.event_member_notices as x
      (event_id, member_id, organization_id, first_sent_at, last_sent_at)
    values (target.id, p_member, target.organization_id, batch, batch)
    on conflict (event_id, member_id)
    do update set last_sent_at = excluded.last_sent_at, sends = x.sends + 1;
  end if;
  insert into public.notifications as n
    (member_id, kind, tag, actor_id, event_id, organization_id, detail, created_at)
  values (p_member, 'event_notice', 'notice:' || target.id::text, me, target.id,
          target.organization_id, null, batch)
  on conflict (member_id, tag) where read_at is null
  do update set created_at = excluded.created_at, actor_id = excluded.actor_id,
                detail = null, seen_at = null;
  perform public.push_notify_send(
    'event_notice', jsonb_build_object('event_id', target.id, 'batch', batch));
end;
$$;

revoke all on function public.answer_event_join_request(uuid, uuid, boolean) from public, anon;
grant execute on function public.answer_event_join_request(uuid, uuid, boolean) to authenticated;

create function private.event_join_request_owed(p_event text, p_key jsonb)
returns table(endpoint text, p256dh text, auth text, kind text, actor_name text, body text, photo_count integer, subject text, detail text, url text, tag text, badge integer)
language sql
stable
security definer
set search_path = ''
as $$
  select s.endpoint, s.p256dh, s.auth,
         'event_join_request'::text, a.display_name, null::text, n.count,
         e.title, null::text, '/events/' || e.id::text || '/guests', n.tag,
         public.notification_badge(r.id)
    from public.notifications n
    join public.events e on e.id = n.event_id
    join public.members r on r.id = n.member_id and r.status = 'active'
    join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
    left join public.members a on a.id = n.actor_id
   where p_event = 'event_join_request'
     and n.kind = 'event_join_request'
     and n.created_at = (p_key ->> 'batch')::timestamptz
     and n.read_at is null
     and not private.blocked_between(r.id, n.actor_id);
$$;

revoke all on function private.event_join_request_owed(text, jsonb) from public, anon, authenticated;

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
    union all
    select j.* from private.event_join_request_owed(p_event, p_key) j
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
                   'event_starting', 'check_in_reminder', 'event_changed', 'staff_verified',
                   'event_join_request') then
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

create or replace view public.events_to_ask with (security_barrier = true) as
select e.id, e.short_link, e.title, e.description, e.description_html, e.detail_summary,
       e.start_time, e.end_time, e.location, e.city,
       null::text as url,
       null::text as registration_url,
       e.event_format, e.organization_id, e.host_name, e.feed_id, e.series_id,
       e.photo_path, e.photo_alt, e.more_photos, e.timezone, e.all_day, e.state,
       e.audience,
       null::jsonb as admin_override,
       null::jsonb as feed_values,
       null::text as meeting_url,
       e.postal_code, e.cancelled_at, e.open_to_asks,
       case when e.event_format = 'in_person' then e.access_details end as access_details,
       e.location_precision, e.created_at, e.updated_at
  from public.events e
 where e.open_to_asks
   and e.audience in ('people', 'groups')
   and (select public.is_member())
   and not public.can_see_event(e.id)
   and not exists (
     select 1 from public.member_blocks x
      where (x.blocker_id = e.added_by and x.blocked_id = auth.uid())
         or (x.blocker_id = auth.uid() and x.blocked_id = e.added_by)
   );

create function public.visible_events()
returns setof public.events_to_ask
language sql
stable
as $$
  select e.id, e.short_link, e.title, e.description, e.description_html, e.detail_summary,
         e.start_time, e.end_time, e.location, e.city, e.url, e.registration_url,
         e.event_format, e.organization_id, e.host_name, e.feed_id, e.series_id,
         e.photo_path, e.photo_alt, e.more_photos, e.timezone, e.all_day, e.state,
         e.audience, e.admin_override, e.feed_values, e.meeting_url,
         e.postal_code, e.cancelled_at, e.open_to_asks, e.access_details,
         e.location_precision, e.created_at, e.updated_at
    from public.events e
  union all
  select a.* from public.events_to_ask a
$$;

comment on function public.visible_events() is
  'Every event the reader sees, in one read: events (a guest''s, every link) and events_to_ask (may only ask, no links). See 20261203200000.';

revoke all on function public.visible_events() from public, anon;
grant execute on function public.visible_events() to authenticated;

-- Any date of the series the reader may browse. Definer: events' policy would
-- hide the dates they may only ask to join.
revoke all on public.events_to_ask from public, anon, authenticated;
grant select on public.events_to_ask to authenticated;

create function private.can_browse_series(series uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select public.is_member() and exists (
    select 1 from public.events e
     where e.series_id = series
       and (e.audience in ('public', 'club') or public.can_browse_event(e.id))
  );
$$;

revoke all on function private.can_browse_series(uuid) from public, anon;
grant execute on function private.can_browse_series(uuid) to authenticated;

drop policy "members read the tags of events they can see" on public.event_tags;
create policy "members read the tags of events they can see" on public.event_tags
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.id = event_tags.event_id and e.audience in ('public', 'club'))
    or public.can_browse_event(event_tags.event_id)));

drop policy "members read the days of the events they can see" on public.event_days;
create policy "members read the days of the events they can see" on public.event_days
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.id = event_days.event_id and e.audience in ('public', 'club'))
    or public.can_browse_event(event_days.event_id)));

drop policy "members read the co-hosts of events they can see" on public.event_cohosts;
create policy "members read the co-hosts of events they can see" on public.event_cohosts
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.id = event_cohosts.event_id and e.audience in ('public', 'club'))
    or public.can_browse_event(event_cohosts.event_id)));

drop policy "members read the series of events they can see" on public.event_series;
create policy "members read the series of events they can see" on public.event_series
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.series_id = event_series.id and e.audience in ('public', 'club'))
    or private.can_browse_series(event_series.id)));

drop function private.can_see_series(uuid);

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
$function$;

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

CREATE OR REPLACE FUNCTION public.public_event(event uuid)
 RETURNS TABLE(id uuid, title text, description text, description_html text, start_time timestamp with time zone, end_time timestamp with time zone, all_day boolean, timezone text, location text, city text, state text, event_format text, url text, registration_url text, photo_path text, photo_alt text, more_photos jsonb, organization_id uuid, organization_name text, organization_short_code text, organization_logo_path text, takes_rsvps boolean, access_details text, cancelled_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select e.id, e.title, e.description, e.description_html, e.start_time, e.end_time,
         e.all_day, e.timezone, e.location, e.city, e.state, e.event_format,
         case when h.hidden then null else e.url end,
         case when h.hidden then null else e.registration_url end,
         e.photo_path, e.photo_alt, e.more_photos,
         o.id, o.name, o.short_code, o.logo_path,
         e.feed_id is null or coalesce(o.collects_rsvps, false),
         case when h.hidden and e.event_format is distinct from 'in_person' then null else e.access_details end,
         e.cancelled_at
    from public.events e
    left join public.organizations o on o.id = e.organization_id and o.removed_at is null
    -- Open to asks, how to join is for its guests only (20261201160000).
    cross join lateral (
      select e.open_to_asks and e.audience in ('people', 'groups') and not public.can_see_event(e.id) as hidden
    ) h
   where e.id = event
     and (not private.event_link_is_closed(e.audience) or public.can_see_event(e.id));
$function$;

alter table public.events drop constraint events_never_open_to_asks;
comment on column public.events.open_to_asks is
  'On an invite-only or group event, other members see it and may ask to join (20261128200000). Set through set_event_visibility.';
