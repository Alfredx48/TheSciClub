-- What the import passed over (the owner's team, 2026-12-29).
--
-- The agent checks each event that was read, so one the reading passed over was never noticed.
-- It now also gets each source's own words beside the whole list read from them, every run, and
-- names what is on one and not the other. That is kept here, one row for each source, the last
-- answer in place of the one before. Nothing is added or taken off for it: a missed event means
-- the reading needs a look, so administrators are told (Admin > New events).
--
-- Row level security with no policy: the event-drafts function writes through
-- save_event_list_checks, administrators read through admin_event_list_checks.
--
-- Probe: supabase/tests/event-drafts.sql.
-- Undo: supabase/undo/20261230000000.sql.

create table public.event_list_checks (
  source text primary key check (source ~ '^[a-z0-9-]{1,40}$'),
  checked_at timestamptz not null default now(),
  events_read integer not null,
  -- [{ what, when, why }]
  missing jsonb not null default '[]'::jsonb check (jsonb_typeof(missing) = 'array'),
  extra jsonb not null default '[]'::jsonb check (jsonb_typeof(extra) = 'array')
);
alter table public.event_list_checks enable row level security;
revoke all on table public.event_list_checks from public, anon, authenticated, service_role;
comment on table public.event_list_checks is
  'For each source of the event drafts: what the agent found on it that was not read, or read and not on it, when it last compared the two.';

create function public.save_event_list_checks(p_lists jsonb)
returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare
  saved integer;
begin
  if jsonb_typeof(p_lists) is distinct from 'array' or jsonb_array_length(p_lists) > 20 then
    raise exception 'At most 20 lists at a time.' using errcode = '22023';
  end if;
  insert into public.event_list_checks as c (source, events_read, missing, extra)
  select l ->> 'source', (l ->> 'read')::integer, l -> 'missing', l -> 'extra'
    from jsonb_array_elements(p_lists) l
  on conflict (source) do update
     set checked_at = now(), events_read = excluded.events_read,
         missing = excluded.missing, extra = excluded.extra;
  get diagnostics saved = row_count;
  return saved;
end;
$$;
comment on function public.save_event_list_checks(jsonb) is
  'For the event-drafts function: what the agent found missing from each source''s list, or not on the source, in place of its last answer.';

create function public.admin_event_list_checks()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only administrators read the event drafts.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(c) order by c.source) from public.event_list_checks c),
                  '[]'::jsonb);
end;
$$;
comment on function public.admin_event_list_checks() is
  'For administrators: what the agent found missing from each source''s list of event drafts, or not on the source.';

revoke all on function public.save_event_list_checks(jsonb) from public, anon, authenticated;
grant execute on function public.save_event_list_checks(jsonb) to service_role;
revoke all on function public.admin_event_list_checks() from public, anon;
grant execute on function public.admin_event_list_checks() to authenticated;
