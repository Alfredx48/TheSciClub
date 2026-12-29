-- Event drafts are saved by a function that can do nothing else (the owner's team, 2026-12-29).
--
-- The import runs in a Claude Code scheduled task. Until now that session ran the import's SQL
-- through a database connector, which reaches every table. It now has no connector: its script
-- calls the event-drafts Edge Function, whose key opens these two calls and nothing else:
--   event_drafts_to_check: which of the events read are new, changed or never checked
--   save_event_drafts: saves those as drafts
-- Both are for the service role only, which is the function's. Neither reads a draft back,
-- approves one, or touches public.events, and a person's correction still stays over the
-- agent's. The session's own call, with a payload packed for copying by hand, goes.

drop function private.save_event_drafts(text, text);

create function public.event_drafts_to_check(p_sources text[], p_seen text)
returns text
language sql volatile security definer set search_path = '' as $$
  select private.event_drafts_to_check(p_sources, p_seen);
$$;
comment on function public.event_drafts_to_check(text[], text) is
  'For the event-drafts function: the keys, of the events just read, that are new, changed or never checked, or ''none''. Marks as missing those of these sources no longer given.';

-- Drafts: [{ source, id, key, hash, said, corrections: { field: { value, why } }, check,
--   copy: { source, id, match } }]. The function has held each to its shape.
create function public.save_event_drafts(p_drafts jsonb)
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
comment on function public.save_event_drafts(jsonb) is
  'For the event-drafts function: saves what the import read and what the agent said of it. A person''s correction stays over the agent''s.';

revoke all on function public.event_drafts_to_check(text[], text) from public, anon, authenticated;
revoke all on function public.save_event_drafts(jsonb) from public, anon, authenticated;
grant execute on function public.event_drafts_to_check(text[], text) to service_role;
grant execute on function public.save_event_drafts(jsonb) to service_role;
