-- Undoes 20261204210000_pictures_in_an_events_words.sql: set_event_more_photos as
-- 20261123130000 left it. Run only once no event's more_photos has an "inline" item,
-- or those pictures become ordinary ones in the row, past its limit of 6, and the
-- check below fails on any event with more than 6.

alter table public.events drop constraint events_more_photos_shape;
alter table public.events
  add constraint events_more_photos_shape check (
    jsonb_typeof(more_photos) = 'array' and jsonb_array_length(more_photos) <= 6
  );

comment on column public.events.more_photos is
  'Up to six pictures besides the cover, each {path, alt}. Written by set_event_more_photos. See 20261031060000.';

create or replace function public.set_event_more_photos(event uuid, photos jsonb)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing public.events%rowtype;
  wanted jsonb := '[]'::jsonb;
  item jsonb;
  item_path text;
  item_alt text;
  gone text[];
begin
  if auth.uid() is null then
    raise exception 'You are not signed in.' using errcode = '42501';
  end if;
  select * into existing from public.events e where e.id = event for update;
  if not found then
    raise exception 'That event is not on the calendar any more.' using errcode = 'P0002';
  end if;
  if not public.may_change_event(event) then
    raise exception 'You cannot change this event.' using errcode = '42501';
  end if;
  if photos is null or jsonb_typeof(photos) <> 'array' then
    raise exception 'That is not a list of pictures.' using errcode = '22023';
  end if;
  if jsonb_array_length(photos) > 6 then
    raise exception 'An event can have up to 6 more pictures.' using errcode = '22023';
  end if;

  for item in select value from jsonb_array_elements(photos) loop
    item_path := item ->> 'path';
    item_alt := nullif(btrim(coalesce(item ->> 'alt', '')), '');
    if item_path is null then
      raise exception 'That is not a list of pictures.' using errcode = '22023';
    end if;
    if char_length(coalesce(item_alt, '')) > 200 then
      raise exception 'The description of a picture can be 200 characters at most.' using errcode = '22023';
    end if;
    -- One it already has is always allowed: on a later date of a series the
    -- file is in the first date's folder.
    if not existing.more_photos @> jsonb_build_array(jsonb_build_object('path', item_path)) then
      if item_path !~ ('^events/' || event::text || '/[A-Za-z0-9_-]{1,80}\.[a-z0-9]{1,5}$') then
        raise exception 'That picture is not in this event''s folder.' using errcode = '22023';
      end if;
      if not exists (
        select 1 from storage.objects o
         where o.bucket_id = 'photos' and o.name = item_path
      ) then
        raise exception 'That picture was not uploaded.' using errcode = 'P0002';
      end if;
    end if;
    if not wanted @> jsonb_build_array(jsonb_build_object('path', item_path)) then
      wanted := wanted || jsonb_build_array(
        jsonb_build_object('path', item_path, 'alt', coalesce(item_alt, ''))
      );
    end if;
  end loop;

  update public.events e
     set more_photos = wanted,
         updated_at = now()
   where e.id = event
      or (
        existing.series_id is not null
        and e.series_id = existing.series_id
        and e.feed_id is null
        and e.start_time > existing.start_time
        and public.may_change_event(e.id)
      );

  if existing.series_id is not null then
    update public.event_series s
       set template = s.template || jsonb_build_object('more_photos', wanted),
           updated_at = now()
     where s.id = existing.series_id and s.feed_id is null;
  end if;

  select coalesce(array_agg(was.path), '{}') into gone
    from (
      select distinct old_item ->> 'path' as path
        from jsonb_array_elements(existing.more_photos) as old_item
    ) was
   where not exists (
           select 1 from public.events e
            where e.photo_path = was.path
               or e.more_photos @> jsonb_build_array(jsonb_build_object('path', was.path))
         )
     and not exists (
           select 1 from public.event_series s
            where s.template ->> 'photo_path' = was.path
               or s.template -> 'more_photos' @> jsonb_build_array(jsonb_build_object('path', was.path))
         );
  return gone;
end;
$$;
