-- ============================================================================
-- Pictures in an event's words
--
-- The owner, 2026-12-04: "make both the details and accessibility rich text
-- boxes that allow for inline pictures to be pasted in." A picture pasted into
-- About it or Accessibility stays where it was pasted. The words name it as a
-- line `![Photo](photo:<its id>)`; the picture itself is one more item of the
-- event's more_photos, marked `"inline": true`, filed as
-- events/<event>/<its id>.<ext>.
--
-- Kept in more_photos rather than a column of its own, so what already holds
-- for an event's pictures holds for these with nothing else changed: who may
-- read the file (the photos bucket's policy names more_photos), the copy on
-- later dates of a repeating event and in its template, and the clean-up of a
-- file nothing names any more.
--
-- An installed iPhone app that predates this shows an inline picture in the
-- row under the cover, and its words skip the line naming it (PostBody draws
-- only a photograph it was given). When it saves the event's pictures it sends
-- the items back without `inline`: an item already marked keeps its mark.
--
-- Up to 6 pictures in the row, as before, and up to 20 in the words, so the
-- column's own check (20261031060000: at most 6 items) is loosened to 26.
-- The function keeps its signature: create or replace.
-- ============================================================================

alter table public.events drop constraint events_more_photos_shape;
alter table public.events
  add constraint events_more_photos_shape check (
    jsonb_typeof(more_photos) = 'array' and jsonb_array_length(more_photos) <= 26
  );

comment on column public.events.more_photos is
  'Pictures besides the cover, each {path, alt}: up to six in the row under the cover, and up to twenty more marked "inline": true, named in the words as ![Photo](photo:<id>). Written by set_event_more_photos. See 20261031060000 and 20261204210000.';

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
  item_inline boolean;
  in_row integer := 0;
  in_words integer := 0;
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

  for item in select value from jsonb_array_elements(photos) loop
    item_path := item ->> 'path';
    item_alt := nullif(btrim(coalesce(item ->> 'alt', '')), '');
    if item_path is null then
      raise exception 'That is not a list of pictures.' using errcode = '22023';
    end if;
    if char_length(coalesce(item_alt, '')) > 200 then
      raise exception 'The description of a picture can be 200 characters at most.' using errcode = '22023';
    end if;
    -- Marked by whoever sent it, or kept from before when an older app sends it unmarked.
    item_inline := coalesce(
      (item ->> 'inline')::boolean,
      existing.more_photos @> jsonb_build_array(jsonb_build_object('path', item_path, 'inline', true)),
      false
    );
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
      if item_inline then
        in_words := in_words + 1;
        wanted := wanted || jsonb_build_array(
          jsonb_build_object('path', item_path, 'alt', coalesce(item_alt, ''), 'inline', true)
        );
      else
        in_row := in_row + 1;
        wanted := wanted || jsonb_build_array(
          jsonb_build_object('path', item_path, 'alt', coalesce(item_alt, ''))
        );
      end if;
    end if;
  end loop;

  if in_row > 6 then
    raise exception 'An event can have up to 6 more pictures.' using errcode = '22023';
  end if;
  if in_words > 20 then
    raise exception 'An event''s words can hold up to 20 pictures.' using errcode = '22023';
  end if;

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
