-- ============================================================================
-- Events read from an organization's own calendar are drafts first
-- ============================================================================
-- The new event import reads events from the organizations that run them, has each new or
-- changed one checked, and keeps them current. Until it is trusted it writes here and not in
-- public.events, so nothing members see changes: administrators compare the two.
--
-- One row is one event as one source has it:
--
--   said         what the source says, as the reader read it
--   corrections  { field: { value, by, why, at } }, put over `said`; by is 'agent' or 'person',
--                and a person's is never replaced by the agent's
--   checked_at   when the agent last checked it; empty is not checked yet, so tried again
--   same_as      the draft this one is another copy of, and `match`: 'copy', 'maybe' (a person
--                says) or 'different' (a person said)
--   event_id     the event members see today, when there is one
--   approved_at  counts only while it is later than changed_at: a later change comes back
--
-- Row level security with no policy: nobody reads or writes it directly. The import goes through
-- private.event_drafts_to_check and private.save_event_drafts; administrators through four:
--   admin_event_drafts()                                   every draft still to come
--   admin_approve_event_drafts(drafts, approved)           right as they are, or not after all
--   admin_correct_event_draft(draft, field, value, reason) the right value, or none to undo
--   admin_match_event_draft(draft, same)                   another copy, or its own event
--
-- Additive: no shipped app asks for any of it, and public.events is not touched.
--
-- Probe: supabase/tests/event-drafts.sql.
-- Undo: supabase/undo/20261229200000.sql.
-- ============================================================================

create table public.event_drafts (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source ~ '^[a-z0-9-]{1,40}$'),
  external_id text not null,
  said jsonb not null check (jsonb_typeof(said) = 'object'),
  corrections jsonb not null default '{}'::jsonb check (jsonb_typeof(corrections) = 'object'),
  checked_at timestamptz,
  check_result jsonb,
  same_as uuid references public.event_drafts (id) on delete set null,
  match text check (match in ('copy', 'maybe', 'different')),
  match_by text check (match_by in ('code', 'person')),
  event_id uuid references public.events (id) on delete set null,
  missing_since timestamptz,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  -- What the reader made of it last time, shortened: how a night knows what is new or changed.
  read_key text not null default '',
  read_hash text not null default '',
  changed_at timestamptz not null default now(),
  approved_at timestamptz,
  approved_by uuid references public.members (id) on delete set null,
  unique (source, external_id),
  check (same_as is distinct from id)
);

create index event_drafts_same_as on public.event_drafts (same_as) where same_as is not null;
create index event_drafts_event on public.event_drafts (event_id) where event_id is not null;
create index event_drafts_approved_by on public.event_drafts (approved_by)
  where approved_by is not null;

comment on table public.event_drafts is
  'Events as their organizations'' own calendars have them, before members see any of it. Written by the import; read and reviewed by administrators through admin_event_drafts and its three companions.';

alter table public.event_drafts enable row level security;
revoke all on table public.event_drafts from public, anon, authenticated, service_role;
create index event_drafts_read_key on public.event_drafts (read_key);

-- What a draft comes to: the source's words with the corrections over them.
create function private.event_draft_now(said jsonb, corrections jsonb)
returns jsonb
language sql immutable set search_path = '' as $$
  select said || coalesce(
    (select jsonb_object_agg(c.key, c.value -> 'value') from jsonb_each(corrections) c),
    '{}'::jsonb
  );
$$;
revoke all on function private.event_draft_now(jsonb, jsonb) from public, anon, authenticated;

create function private.persons_corrections(corrections jsonb)
returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(c.key, c.value), '{}'::jsonb)
    from jsonb_each(corrections) c where c.value ->> 'by' = 'person';
$$;
revoke all on function private.persons_corrections(jsonb) from public, anon, authenticated;

-- The import's two calls. It has no key to this database: a Claude session runs them for it, so
-- what goes to and fro is kept small, and a payload says its own checksum.

-- Every event read, as 14 letters each: 8 that name it and 6 for what was read. Answers with the
-- names of those new, changed or never checked, or 'none'.
create function private.event_drafts_to_check(sources text[], seen text)
returns text
language plpgsql volatile set search_path = '' as $$
declare
  answer text;
begin
  if seen !~ '^([0-9a-f]{14})+$' then
    raise exception 'That list was altered.' using errcode = '22023';
  end if;
  create temp table read_tonight on commit drop as
    select substr(seen, i, 8) as key, substr(seen, i + 8, 6) as hash
      from generate_series(1, length(seen), 14) i;

  update public.event_drafts d
     set last_seen_at = now(), missing_since = null
    from pg_temp.read_tonight r
   where r.key = d.read_key and d.source = any (sources);
  update public.event_drafts d
     set missing_since = coalesce(d.missing_since, now())
   where d.source = any (sources)
     and (d.said ->> 'start_time')::timestamptz > now()
     and not exists (select 1 from pg_temp.read_tonight r where r.key = d.read_key);

  select string_agg(r.key, '' order by r.key) into answer
    from pg_temp.read_tonight r
    left join public.event_drafts d on d.read_key = r.key and d.source = any (sources)
   where d.id is null or d.read_hash <> r.hash or d.checked_at is null;
  drop table pg_temp.read_tonight;
  return coalesce(answer, 'none');
end;
$$;

-- Saves drafts: { texts: { key: description },
--   programs: { n: { source, said, text, corrections, check } },
--   rows: [{ id, key, hash, of: n, said, copy: { source, id, match } }] },
-- a row being one date of its program and its own `said` going over it. A person's correction of a field stays
-- over the agent's, and so does what a person said about a copy.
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

revoke all on function private.event_drafts_to_check(text[], text) from public, anon, authenticated;
revoke all on function private.save_event_drafts(text, text) from public, anon, authenticated;

create function public.admin_event_drafts()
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

comment on function public.admin_event_drafts() is
  'For administrators: every event draft still to come, soonest first, with its corrections and the event members see today.';

-- Several at once: the dates of one weekly program are looked at together.
create function public.admin_approve_event_drafts(drafts uuid[], approved boolean)
returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only administrators approve event drafts.' using errcode = '42501';
  end if;
  update public.event_drafts d
     set approved_at = case when approved then clock_timestamp() end,
         approved_by = case when approved then (select auth.uid()) end
   where d.id = any (drafts);
  if not found then
    raise exception 'Those drafts are not there any more.' using errcode = 'P0002';
  end if;
end;
$$;

create function public.admin_correct_event_draft(
  draft uuid,
  field text,
  value text,
  reason text
)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  clean text := btrim(coalesce(value, ''));
  kept jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only administrators correct an event draft.' using errcode = '42501';
  end if;
  if field is null or field not in
     ('title', 'description', 'start_time', 'end_time', 'location', 'registration_url', 'status') then
    raise exception 'That part of an event cannot be corrected here.' using errcode = '22023';
  end if;

  if value is not null then
    if char_length(clean) > 4000 or char_length(coalesce(reason, '')) > 500 then
      raise exception 'That is too long.' using errcode = '22023';
    end if;
    if field in ('title', 'start_time') and clean = '' then
      raise exception 'An event needs a name and a start.' using errcode = '22023';
    end if;
    if field = 'registration_url' and clean <> '' and clean !~* '^https?://[^\s]+$' then
      raise exception 'A link starts with https://' using errcode = '22023';
    end if;
    if field = 'status' and clean not in ('on', 'closed', 'cancelled') then
      raise exception 'It is on, closed to sign-ups or cancelled.' using errcode = '22023';
    end if;
    if field in ('start_time', 'end_time') and clean <> '' then
      begin
        clean := to_char(clean::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
      exception when others then
        raise exception 'That is not a date and time.' using errcode = '22023';
      end;
    end if;
    kept := jsonb_build_object(field, jsonb_build_object(
      'value', case when clean = '' and field in ('end_time', 'registration_url')
                    then 'null'::jsonb else to_jsonb(clean) end,
      'by', 'person',
      'why', nullif(btrim(coalesce(reason, '')), ''),
      'at', now()));
  end if;

  update public.event_drafts d
     set corrections = (d.corrections - field) || coalesce(kept, '{}'::jsonb),
         changed_at = clock_timestamp()
   where d.id = draft;
  if not found then
    raise exception 'That draft is not there any more.' using errcode = 'P0002';
  end if;
end;
$$;

create function public.admin_match_event_draft(draft uuid, same boolean)
returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only administrators match event drafts.' using errcode = '42501';
  end if;
  if same is null then
    raise exception 'Say whether it is the same event.' using errcode = '22023';
  end if;
  update public.event_drafts d
     set match = case when same then 'copy' else 'different' end, match_by = 'person'
   where d.id = draft and d.same_as is not null;
  if not found then
    raise exception 'That draft has nothing to be matched with.' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.admin_event_drafts() from public, anon;
revoke all on function public.admin_approve_event_drafts(uuid[], boolean) from public, anon;
revoke all on function public.admin_correct_event_draft(uuid, text, text, text) from public, anon;
revoke all on function public.admin_match_event_draft(uuid, boolean) from public, anon;
grant execute on function public.admin_event_drafts() to authenticated;
grant execute on function public.admin_approve_event_drafts(uuid[], boolean) to authenticated;
grant execute on function public.admin_correct_event_draft(uuid, text, text, text) to authenticated;
grant execute on function public.admin_match_event_draft(uuid, boolean) to authenticated;
