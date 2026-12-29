-- Undo 20261230020000_a_checked_event_goes_on_the_calendar.sql. Events already added stay on the
-- calendar, and their calendars' rows with them. Deploy the event-drafts function without its
-- publish action too: it calls what is dropped here.

drop trigger event_drafts_reviewed on public.event_drafts;
drop function private.event_draft_reviewed();
drop function public.publish_event_drafts();
drop function private.publish_event_drafts(uuid, integer);
drop function private.calendar_cancels_event(uuid);
drop function private.event_from_draft(public.event_drafts, public.data_feeds);
drop function private.plain_name(text);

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
    (source, external_id, read_key, read_hash, said, corrections, checked_at, check_result)
  select r ->> 'source', r ->> 'id', r ->> 'key', r ->> 'hash',
         r -> 'said',
         coalesce((select jsonb_object_agg(c.key, jsonb_build_object(
                     'value', c.value -> 'value', 'why', c.value -> 'why', 'by', 'agent', 'at', now()))
                    from jsonb_each(r -> 'corrections') c), '{}'::jsonb),
         case when jsonb_typeof(r -> 'check') = 'object' then now() end,
         case when jsonb_typeof(r -> 'check') = 'object' then jsonb_strip_nulls(r -> 'check') end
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
     and o.event_id is distinct from d.event_id;
  return saved;
end;
$$;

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

alter table public.event_drafts drop column calendar, drop column published_at;
