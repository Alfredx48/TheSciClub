-- ============================================================================
-- A checked event goes on the calendar
-- ============================================================================
-- The import read, matched and checked events and stopped at the review list. Now, for a source
-- that is switched on, publish_event_drafts puts them on the calendar and keeps them current:
--
--   right, corrected, unsure   added; an unsure one still waits under Needs a look
--   not checked                held until it is, or a person approves it
--   a copy, or maybe one       not added: the organizer's own event is, or a person says first
--   no longer on its source    left as it is
--   cancelled at its source    marked cancelled, and who answered is told; never added
--
-- An event already on the calendar from the same source is taken over, so its answers stay. What
-- an administrator changed on the event itself stays over the import (admin_override), and one
-- they deleted does not come back.
--
-- **Off everywhere until switched on, one source at a time**, on its calendar's row:
--   update public.data_feeds set is_active = false,   -- today's import leaves it alone
--          options = options || '{"from_drafts": "borp"}' where feed_type = 'borp-calendar';
--
-- Reached by the event-drafts function (service role) and, for one draft, by an administrator's
-- correction, approval or match. Additive: no shipped app asks for any of it.
--
-- Probe: supabase/tests/event-drafts.sql.
-- Undo: supabase/undo/20261230020000.sql.
-- ============================================================================

alter table public.event_drafts
  add column calendar jsonb check (jsonb_typeof(calendar) = 'object'),
  add column published_at timestamptz;
comment on column public.event_drafts.calendar is
  'What the calendar shows beyond the event''s own words: { format, tags, series, contact }, worked out by the import.';
comment on column public.event_drafts.published_at is
  'When it was put on the calendar. Set with no event_id: somebody deleted the event, so it is not added again.';

-- Two calendars today's import does not read. It never will: these rows start inactive.
alter table public.data_feeds drop constraint data_feeds_feed_type_check;
alter table public.data_feeds add constraint data_feeds_feed_type_check check (feed_type in (
  'norcalsci-events', 'adaptiverechub-events', 'naturetrack-trax', 'tribe-events', 'ics-events',
  'usta-wheelchair', 'usahockey-sled', 'uspsa-events', 'reeve-support-groups', 'triumph-events',
  'squarespace-events', 'activenet-events', 'unrecables-trips', 'mycalendar-events',
  'paracliffhangers-meetups', 'borp-calendar'
));
insert into public.data_feeds (name, feed_url, feed_type, organization_id, is_active)
values
  ('BORP calendar', 'https://youthsports-pixel.github.io/borp-calendar/calendar-data.json',
   'borp-calendar', (select id from public.organizations where short_code = 'BORP'), false),
  ('Shared Adventures calendar',
   'https://calendar.google.com/calendar/ical/sharedadventures.santacruz%40gmail.com/public/basic.ics',
   'ics-events', (select id from public.organizations where short_code = 'SA'), false)
on conflict (feed_url) do nothing;

create function private.plain_name(name text)
returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(lower(coalesce(name, '')), '[^a-z0-9]+', ' ', 'g'));
$$;
revoke all on function private.plain_name(text) from public, anon, authenticated;

-- A draft as the calendar's own columns.
create function private.event_from_draft(d public.event_drafts, feed public.data_feeds)
returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  now_ jsonb := private.event_draft_now(d.said, d.corrections);
  place text := coalesce(now_ ->> 'location', '');
  -- "..., Santa Cruz, CA 95060, USA"
  town text[] := regexp_match(place, ',\s*([A-Za-z][A-Za-z .''-]*),\s*([A-Z]{2})(?:\s+(\d{5})(?:-\d{4})?)?(?:,\s*USA)?$');
  host uuid;
begin
  select o.id into host from public.organizations o
   where private.plain_name(now_ ->> 'host_name') <> ''
     and private.plain_name(now_ ->> 'host_name')
         in (select private.plain_name(n) from unnest(o.aliases || o.name) n)
   limit 1;
  return jsonb_build_object(
    'title', now_ ->> 'title',
    'description', concat_ws(E'\n\n', nullif(now_ ->> 'description', ''),
      case when now_ -> 'members_only' = 'true'::jsonb then 'BORP membership required.' end,
      case when now_ ->> 'status' = 'closed' then 'Sign-ups are closed.' end),
    'start_time', now_ ->> 'start_time',
    'end_time', now_ ->> 'end_time',
    'location', place,
    'city', town[1],
    'state', town[2],
    'postal_code', town[3],
    'url', coalesce(now_ ->> 'url', now_ ->> 'program_page', now_ ->> 'registration_url'),
    'registration_url', now_ ->> 'registration_url',
    'event_format', case when d.calendar ->> 'format' = 'hybrid' then 'hybrid'
                         when place = '' then 'online'
                         when d.corrections -> 'location' ->> 'by' = 'person' then 'in_person'
                         else coalesce(d.calendar ->> 'format', 'in_person') end,
    'organization_id', coalesce(host, feed.organization_id),
    'host_name', now_ ->> 'host_name',
    'timezone', now_ ->> 'timezone',
    'all_day', coalesce((now_ ->> 'all_day')::boolean, false),
    'needs_pii_review', coalesce((d.calendar ->> 'contact')::boolean, false)
  );
end;
$$;
revoke all on function private.event_from_draft(public.event_drafts, public.data_feeds)
  from public, anon, authenticated;

-- As cancel_event (20261127100000), for a date its own calendar cancelled.
create function private.calendar_cancels_event(p_event uuid)
returns void
language plpgsql set search_path = '' as $$
declare
  batch timestamptz := clock_timestamp();
  told integer;
begin
  insert into public.notifications as n
    (member_id, kind, tag, actor_id, event_id, detail, count, created_at)
  select r.member_id, 'event_changed',
         case when r.status = 'going' then 'event_cancelled:' else 'event_cancelled_bell:' end
           || coalesce(e.series_id, e.id)::text,
         null, e.id, 'cancelled:' || e.title, 1, batch
    from public.events e
    join public.event_rsvps r on r.event_id = e.id and r.status in ('going', 'interested')
    join public.members m on m.id = r.member_id and m.status = 'active'
   where e.id = p_event
  on conflict (member_id, tag) where read_at is null
  do update set count = n.count + 1, detail = excluded.detail, event_id = excluded.event_id,
                actor_id = null, created_at = excluded.created_at, seen_at = null;
  get diagnostics told = row_count;
  update public.events set cancelled_at = now(), updated_at = now() where id = p_event;
  delete from public.event_rsvps where event_id = p_event;
  if told > 0 then
    perform public.push_notify_send('event_changed', jsonb_build_object('batch', batch));
  end if;
end;
$$;
revoke all on function private.calendar_cancels_event(uuid) from public, anon, authenticated;

-- At most `at_once` events are written in one call; `left` is how many still wait.
create function private.publish_event_drafts(one uuid default null, at_once integer default 60)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  d public.event_drafts;
  feed public.data_feeds;
  was public.events;
  row_ public.events;
  given jsonb;
  held jsonb;
  series uuid;
  cancelled boolean;
  added integer := 0;
  changed integer := 0;
  stopped integer := 0;
  left_ integer := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('publish_event_drafts', 0));

  -- Already on the calendar from the same source: that event is this draft's.
  update public.event_drafts x
     set event_id = e.id
    from public.data_feeds f
    join public.events e on e.feed_id = f.id
   where f.options ->> 'from_drafts' = x.source and e.external_id = x.external_id
     and x.event_id is null and x.published_at is null
     and (one is null or x.id = one);

  for d in
    select x.* from public.event_drafts x
      join public.data_feeds f on f.options ->> 'from_drafts' = x.source
     where (one is null or x.id = one)
       and x.missing_since is null
       and (x.match is null or x.match = 'different')
       and (x.checked_at is not null or x.approved_at >= x.changed_at)
       and (x.event_id is not null or x.published_at is null)
       and (private.event_draft_now(x.said, x.corrections) ->> 'start_time')::timestamptz > now()
     order by x.said ->> 'start_time', x.id
  loop
    select * into strict feed from public.data_feeds f
     where f.options ->> 'from_drafts' = d.source order by f.created_at limit 1;
    cancelled := coalesce(private.event_draft_now(d.said, d.corrections) ->> 'status', 'on') = 'cancelled';
    was := null;
    if d.event_id is not null then
      select * into was from public.events e where e.id = d.event_id for update;
    end if;

    if cancelled then
      if was.id is not null and was.cancelled_at is null and was.start_time > now() then
        perform private.calendar_cancels_event(was.id);
        stopped := stopped + 1;
      end if;
      continue;
    end if;

    given := private.event_from_draft(d, feed);
    held := null;
    if was.id is not null then
      -- An administrator's change to the event itself stays, with the calendar's value beside it.
      select jsonb_object_agg(o.key, given -> o.key), given || jsonb_object_agg(o.key, o.value)
        into held, given
        from jsonb_each(coalesce(was.admin_override, '{}'::jsonb)) o
       where given ? o.key
      having count(*) > 0;
      if held is null then
        given := private.event_from_draft(d, feed);
      elsif was.admin_override ? 'description_html' then
        held := held || jsonb_build_object('description_html', '');
      end if;
    end if;
    row_ := jsonb_populate_record(null::public.events, given);

    if was.id is not null
       and (was.title, was.description, was.start_time, was.end_time, was.location, was.city,
            was.url, was.registration_url, was.event_format, was.organization_id, was.host_name,
            was.timezone, was.all_day, was.cancelled_at, was.feed_values)
           is not distinct from
           (row_.title, row_.description, row_.start_time, row_.end_time, row_.location, row_.city,
            row_.url, row_.registration_url, row_.event_format, row_.organization_id, row_.host_name,
            row_.timezone, row_.all_day, null::timestamptz, held) then
      if d.published_at is null then
        update public.event_drafts set published_at = now() where id = d.id;
      end if;
      continue;
    end if;
    if added + changed >= at_once then
      left_ := left_ + 1;
      continue;
    end if;

    if was.id is null then
      series := null;
      if d.calendar ->> 'series' <> '' then
        insert into public.event_series as s (feed_id, series_key, title)
        values (feed.id, d.calendar ->> 'series', row_.title)
        on conflict (feed_id, series_key) do update set title = excluded.title, updated_at = now()
        returning s.id into series;
      end if;
      insert into public.events as e
        (feed_id, external_id, series_id, title, description, start_time, end_time, location, city,
         state, postal_code, url, registration_url, event_format, organization_id, host_name,
         timezone, all_day, needs_pii_review)
      values
        (feed.id, d.external_id, series, row_.title, row_.description, row_.start_time,
         row_.end_time, row_.location, row_.city, row_.state, row_.postal_code, row_.url,
         row_.registration_url, row_.event_format, row_.organization_id, row_.host_name,
         row_.timezone, row_.all_day, row_.needs_pii_review)
      returning e.* into was;
      added := added + 1;
    else
      update public.events e
         set title = row_.title,
             description_html = case when e.description = row_.description
                                     then e.description_html else '' end,
             description = row_.description, start_time = row_.start_time,
             end_time = row_.end_time, location = row_.location, city = row_.city,
             state = row_.state, postal_code = row_.postal_code, url = row_.url,
             registration_url = row_.registration_url, event_format = row_.event_format,
             organization_id = row_.organization_id, host_name = row_.host_name,
             timezone = row_.timezone, all_day = row_.all_day,
             needs_pii_review = row_.needs_pii_review, cancelled_at = null, feed_values = held,
             updated_at = now()
       where e.id = was.id;
      changed := changed + 1;
    end if;
    update public.event_drafts set event_id = was.id, published_at = coalesce(published_at, now())
     where id = d.id;

    -- One a person put on stays.
    delete from public.event_tags t using public.tags g
     where t.event_id = was.id and g.id = t.tag_id and t.source = 'scraper'
       and not coalesce(d.calendar -> 'tags', '[]'::jsonb) ? g.slug;
    insert into public.event_tags (event_id, tag_id, source)
    select was.id, g.id, 'scraper' from public.tags g
     where was.id is not null and coalesce(d.calendar -> 'tags', '[]'::jsonb) ? g.slug
    on conflict do nothing;
  end loop;

  -- The nearby calendars have a few hundred events. Many more in a day is not the import.
  if (select count(*) from public.event_drafts where published_at > now() - interval '1 day') > 1000 then
    raise exception 'Too many new events in one day.' using errcode = '54000';
  end if;
  return jsonb_build_object('added', added, 'changed', changed, 'cancelled', stopped, 'left', left_);
end;
$$;
revoke all on function private.publish_event_drafts(uuid, integer) from public, anon, authenticated;

create function public.publish_event_drafts()
returns jsonb
language sql volatile security definer set search_path = '' as $$
  select private.publish_event_drafts();
$$;
comment on function public.publish_event_drafts() is
  'For the event-drafts function: puts checked drafts on the calendar and keeps them current, for the sources switched on. Answers how many were added, changed and cancelled, and how many still wait.';
revoke all on function public.publish_event_drafts() from public, anon, authenticated;
grant execute on function public.publish_event_drafts() to service_role;

-- A person's correction, approval or match reaches the calendar at once.
create function private.event_draft_reviewed()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    perform private.publish_event_drafts(new.id);
  end if;
  return null;
end;
$$;
revoke all on function private.event_draft_reviewed() from public, anon, authenticated;
create trigger event_drafts_reviewed
  after update of corrections, approved_at, match on public.event_drafts
  for each row
  when (old.corrections is distinct from new.corrections
        or old.approved_at is distinct from new.approved_at
        or old.match is distinct from new.match)
  execute function private.event_draft_reviewed();

-- As 20261229230000, with what the calendar shows, and an event taken over only once.
create or replace function public.save_event_drafts(p_drafts jsonb)
returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare
  saved integer;
begin
  if jsonb_typeof(p_drafts) is distinct from 'array' or jsonb_array_length(p_drafts) > 200 then
    raise exception 'At most 200 drafts at a time.' using errcode = '22023';
  end if;

  insert into public.event_drafts as d
    (source, external_id, read_key, read_hash, said, corrections, checked_at, check_result, calendar)
  select r ->> 'source', r ->> 'id', r ->> 'key', r ->> 'hash',
         r -> 'said',
         coalesce((select jsonb_object_agg(c.key, jsonb_build_object(
                     'value', c.value -> 'value', 'why', c.value -> 'why', 'by', 'agent', 'at', now()))
                    from jsonb_each(r -> 'corrections') c), '{}'::jsonb),
         case when jsonb_typeof(r -> 'check') = 'object' then now() end,
         case when jsonb_typeof(r -> 'check') = 'object' then jsonb_strip_nulls(r -> 'check') end,
         case when jsonb_typeof(r -> 'calendar') = 'object' then r -> 'calendar' end
    from jsonb_array_elements(p_drafts) r
  on conflict (source, external_id) do update
     set read_key = excluded.read_key,
         read_hash = excluded.read_hash,
         said = excluded.said,
         -- Not checked this time: the last corrections stay until it is.
         corrections = case when excluded.checked_at is null then d.corrections
           else excluded.corrections || private.persons_corrections(d.corrections) end,
         checked_at = excluded.checked_at,
         check_result = coalesce(excluded.check_result, d.check_result),
         calendar = coalesce(excluded.calendar, d.calendar),
         missing_since = null,
         last_seen_at = now(),
         changed_at = case
           when private.event_draft_now(d.said, d.corrections) is distinct from
                private.event_draft_now(excluded.said,
                  case when excluded.checked_at is null then d.corrections
                    else excluded.corrections || private.persons_corrections(d.corrections) end)
           then now() else d.changed_at end;
  get diagnostics saved = row_count;
  -- The nearby calendars have a few hundred events. Many more in a day is not the import.
  if (select count(*) from public.event_drafts where first_seen_at > now() - interval '1 day') > 2000 then
    raise exception 'Too many new drafts in one day.' using errcode = '54000';
  end if;

  update public.event_drafts d
     set same_as = o.id, match = r -> 'copy' ->> 'match', match_by = 'code'
    from jsonb_array_elements(p_drafts) r
    left join public.event_drafts o
      on o.source = r -> 'copy' ->> 'source' and o.external_id = r -> 'copy' ->> 'id'
   where d.source = r ->> 'source' and d.external_id = r ->> 'id'
     and d.match_by is distinct from 'person'
     and (o.id is not null or d.same_as is not null);
  update public.event_drafts set match = null, match_by = null where same_as is null and match is not null;

  -- The event members see today: the hub's own, and through it the organizer's.
  update public.event_drafts d set event_id = e.id
    from public.events e
   where d.source = 'hub' and e.external_id = d.external_id and d.event_id is distinct from e.id;
  update public.event_drafts o set event_id = d.event_id
    from public.event_drafts d
   where d.same_as = o.id and d.match = 'copy' and d.event_id is not null
     -- The hub's listing moves on to a program's next date: that date is another event.
     and o.event_id is null and o.published_at is null
     and not exists (select 1 from public.event_drafts x
                      where x.event_id = d.event_id and x.id <> d.id);
  return saved;
end;
$$;

-- As 20261229200000, with whether it was put on the calendar.
create or replace function public.admin_event_drafts()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only administrators read the event drafts.' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id', d.id,
        'source', d.source,
        'said', d.said,
        'now', n.now,
        'corrections', d.corrections,
        'checked_at', d.checked_at,
        'check_result', d.check_result,
        'same_as', d.same_as,
        'match', d.match,
        'match_by', d.match_by,
        'missing_since', d.missing_since,
        'first_seen_at', d.first_seen_at,
        'changed_at', d.changed_at,
        'approved', coalesce(d.approved_at >= d.changed_at, false),
        'published', d.published_at is not null,
        'event', case when e.id is null then null else jsonb_build_object(
          'id', e.id, 'title', e.title, 'start_time', e.start_time, 'end_time', e.end_time,
          'location', e.location, 'registration_url', e.registration_url) end
      )
      order by n.now ->> 'start_time', d.id
    )
    from public.event_drafts d
    cross join lateral (select private.event_draft_now(d.said, d.corrections) as now) n
    left join public.events e on e.id = d.event_id
    where (n.now ->> 'start_time')::timestamptz > now()
  ), '[]'::jsonb);
end;
$$;
