-- ============================================================================
-- An event is saved with who can see it
-- ============================================================================
--   - save_event and save_event_series take the audience too, and set it in the
--     same transaction: both are saved, or neither. The ones without it stay for
--     installed apps that have not updated.
--   - A series keeps the audience of its last date when that is deleted, and the
--     next date made takes it.
--   - An imported date takes the audience of its series when it is given one,
--     from a date of an earlier import, and only ever to a narrower one.
--
-- Undo: supabase/undo/20261227210000.sql.
-- ============================================================================

set local lock_timeout = '2s';

-- ------------------------------------------------ the audience, in one call --
create function public.save_event(
  event uuid, organization uuid, host text, title text, description text, starts timestamptz,
  ends timestamptz, format text, place text, city text, link text, registration text, state text,
  audience text, audience_groups uuid[], audience_organizations uuid[], audience_people uuid[],
  access_details text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved uuid;
begin
  -- Access details left out are left as they are.
  if access_details is null then
    saved := public.save_event(event, organization, host, title, description, starts, ends,
      format, place, city, link, registration, state);
  else
    saved := public.save_event(event, organization, host, title, description, starts, ends,
      format, place, city, link, registration, state, access_details);
  end if;
  perform public.set_event_visibility(
    saved, audience, audience_groups, audience_organizations, audience_people);
  return saved;
end;
$$;

create function public.save_event_series(
  organization uuid, host text, title text, description text, starts timestamptz, ends timestamptz,
  format text, place text, city text, link text, registration text, repeat_unit text,
  repeat_every integer, ends_on date, ends_after integer, state text,
  audience text, audience_groups uuid[], audience_organizations uuid[], audience_people uuid[],
  access_details text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved uuid;
begin
  if access_details is null then
    saved := public.save_event_series(organization, host, title, description, starts, ends,
      format, place, city, link, registration, repeat_unit, repeat_every, ends_on, ends_after,
      state);
  else
    saved := public.save_event_series(organization, host, title, description, starts, ends,
      format, place, city, link, registration, repeat_unit, repeat_every, ends_on, ends_after,
      state, access_details);
  end if;
  perform public.set_event_visibility(
    saved, audience, audience_groups, audience_organizations, audience_people);
  return saved;
end;
$$;

revoke all on function public.save_event(
  uuid, uuid, text, text, text, timestamptz, timestamptz, text, text, text, text, text, text,
  text, uuid[], uuid[], uuid[], text
) from public, anon;
grant execute on function public.save_event(
  uuid, uuid, text, text, text, timestamptz, timestamptz, text, text, text, text, text, text,
  text, uuid[], uuid[], uuid[], text
) to authenticated;
revoke all on function public.save_event_series(
  uuid, text, text, text, timestamptz, timestamptz, text, text, text, text, text, text,
  integer, date, integer, text, text, uuid[], uuid[], uuid[], text
) from public, anon;
grant execute on function public.save_event_series(
  uuid, text, text, text, timestamptz, timestamptz, text, text, text, text, text, text,
  integer, date, integer, text, text, uuid[], uuid[], uuid[], text
) to authenticated;

-- ---------------------------------------- what a series' last date was -------
create table private.series_audiences (
  series_id uuid primary key references public.event_series (id) on delete cascade,
  audience text not null,
  groups uuid[] not null,
  organizations uuid[] not null,
  people uuid[] not null
);
alter table private.series_audiences enable row level security;
revoke all on private.series_audiences from public, anon, authenticated;
comment on table private.series_audiences is
  'Who could see a series'' last date when it was deleted, for the next one made (20261227210000).';

create function private.series_keeps_its_audience()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.events e
              where e.series_id = old.series_id and e.id <> old.id)
     or not exists (select 1 from public.event_series s where s.id = old.series_id) then
    return old;
  end if;
  insert into private.series_audiences (series_id, audience, groups, organizations, people)
  values (
    old.series_id,
    old.audience,
    array(select g.thread_id from public.event_audience_groups g where g.event_id = old.id),
    array(select a.organization_id from public.event_audience_organizations a where a.event_id = old.id),
    array(select i.member_id from public.event_invitees i where i.event_id = old.id)
  )
  on conflict (series_id) do update
    set audience = excluded.audience, groups = excluded.groups,
        organizations = excluded.organizations, people = excluded.people;
  return old;
end;
$$;
revoke all on function private.series_keeps_its_audience() from public, anon, authenticated;

create trigger events_series_keeps_its_audience
  before delete on public.events
  for each row when (old.series_id is not null)
  execute function private.series_keeps_its_audience();

CREATE OR REPLACE FUNCTION private.event_takes_its_series_audience()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  before_it uuid;
  kept private.series_audiences%rowtype;
begin
  if new.series_id is null then
    return new;
  end if;
  select e.id into before_it from public.events e
   where e.series_id = new.series_id and e.id <> new.id
     -- An import's new dates come together, before any of them has its series:
     -- only a date from an earlier import says who sees it.
     and (tg_op = 'INSERT' or e.created_at < new.created_at)
   order by e.start_time desc limit 1;
  if before_it is null then
    -- No date left to ask: as the last one was, kept when it was deleted.
    select * into kept from private.series_audiences k where k.series_id = new.series_id;
    if not found then
      return new;
    end if;
    update public.events set audience = kept.audience where id = new.id;
    insert into public.event_audience_groups (event_id, thread_id)
    select new.id, t.id from public.chat_threads t where t.id = any (kept.groups)
    on conflict do nothing;
    insert into public.event_audience_organizations (event_id, organization_id)
    select new.id, o.id from public.organizations o where o.id = any (kept.organizations)
    on conflict do nothing;
    insert into public.event_invitees (event_id, member_id, invited_by)
    select new.id, m.id, (select a.id from public.members a where a.id = new.added_by)
      from public.members m where m.id = any (kept.people)
    on conflict do nothing;
    return new;
  end if;
  -- An imported date is only ever closed here, never opened.
  if tg_op = 'UPDATE' and (new.audience <> 'club' or exists (
       select 1 from public.events e where e.id = before_it and e.audience = 'club')) then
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

create trigger imported_events_take_their_series_audience
  after update of series_id on public.events
  for each row when (old.series_id is null and new.series_id is not null and new.feed_id is not null)
  execute function private.event_takes_its_series_audience();
