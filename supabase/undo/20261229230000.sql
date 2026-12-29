-- Undo 20261229230000_event_drafts_have_one_way_in.sql: the session's own call, as 20261229200000
-- made it. Take the event-drafts function down too: it calls the two dropped here.

drop function public.save_event_drafts(jsonb);
drop function public.event_drafts_to_check(text[], text);

create function private.save_event_drafts(payload text, checksum text)
returns integer
language plpgsql volatile set search_path = '' as $$
declare
  given jsonb;
  saved integer;
begin
  if md5(payload) <> checksum then
    raise exception 'The payload was altered.' using errcode = '22023';
  end if;
  given := payload::jsonb;
  given := jsonb_set(given, '{rows}', (
    select jsonb_agg(p || r || jsonb_build_object('said', (p -> 'said') || (r -> 'said')))
      from jsonb_array_elements(given -> 'rows') r
      cross join lateral (select given -> 'programs' -> (r ->> 'of') as p) program));

  insert into public.event_drafts as d
    (source, external_id, read_key, read_hash, said, corrections, checked_at, check_result)
  select r ->> 'source', r ->> 'id', r ->> 'key', r ->> 'hash',
         (r -> 'said') || jsonb_build_object('description', given -> 'texts' -> (r ->> 'text')),
         coalesce((select jsonb_object_agg(c.key, jsonb_build_object(
                     'value', case when c.value ? 'text' then given -> 'texts' -> (c.value ->> 'text')
                                   else c.value -> 'value' end,
                     'why', c.value -> 'why', 'by', 'agent', 'at', now()))
                    from jsonb_each(r -> 'corrections') c), '{}'::jsonb),
         case when jsonb_typeof(r -> 'check') = 'object' then now() end,
         case when jsonb_typeof(r -> 'check') = 'object' then r -> 'check' end
    from jsonb_array_elements(given -> 'rows') r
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

  update public.event_drafts d
     set same_as = o.id, match = r -> 'copy' ->> 'match', match_by = 'code'
    from jsonb_array_elements(given -> 'rows') r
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

revoke all on function private.save_event_drafts(text, text) from public, anon, authenticated;
