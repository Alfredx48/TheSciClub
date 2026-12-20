-- Release speed results, kept (2026-12-20). Each night .github/workflows/release-speed.yml
-- times yesterday's baseline release, every release since and what is on tests
-- (scripts/release-speed.mjs). Until now its numbers lived only in the run's report on GitHub.
-- Now its save job sends the middle of each screen's runs here, and Admin › Releases draws the
-- requests to the database each release makes, night by night.
--
-- The workflow signs its report with the vault secret release_speed_result_token (the same
-- value as the site-live environment's RELEASE_SPEED_RESULT_TOKEN secret), the way
-- record_member_journey does. Only numbers are kept: no request lists, no member data.

create table private.release_speed_results (
  id bigint generated always as identity primary key,
  checked_at timestamptz not null,
  -- The git ref timed: a release tag, or origin/tests.
  ref text not null check (ref ~ '^[A-Za-z0-9._/-]{1,100}$'),
  -- The release's build minute (its tag, release-<minute>), as Admin › Releases names it;
  -- null for what is on tests.
  release text check (release ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$'),
  commit text not null check (commit ~ '^[0-9a-f]{7,40}$'),
  baseline boolean not null,
  -- Opening Home, Moving to Chat, Opening a big group, …
  screen text not null check (screen ~ '^[A-Za-z ]{1,60}$'),
  requests integer check (requests between 0 and 10000),
  cpu_ms integer check (cpu_ms between 0 and 600000),
  script_kb integer check (script_kb between 0 and 100000),
  settled_ms integer check (settled_ms between 0 and 600000),
  unique (checked_at, ref, screen)
);

create index release_speed_results_checked_at on private.release_speed_results (checked_at);

create function public.record_release_speed(p_token text, p_checked_at timestamptz, p_results jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  expected text;
  saved integer;
begin
  select decrypted_secret into expected from vault.decrypted_secrets
    where name = 'release_speed_result_token';
  if expected is null or p_token is null
     or extensions.digest(p_token, 'sha256') <> extensions.digest(expected, 'sha256') then
    raise exception 'Invalid release speed credential.' using errcode = '42501';
  end if;
  if p_checked_at is null or p_checked_at > now() + interval '1 hour'
     or p_checked_at < now() - interval '3 days'
     or jsonb_typeof(p_results) is distinct from 'array'
     or jsonb_array_length(p_results) not between 1 and 500 then
    raise exception 'Invalid release speed result.' using errcode = '22023';
  end if;

  insert into private.release_speed_results
    (checked_at, ref, release, commit, baseline, screen, requests, cpu_ms, script_kb, settled_ms)
  select p_checked_at, r.ref, r.release, r.commit, coalesce(r.baseline, false), r.screen,
         r.requests, r.cpu_ms, r.script_kb, r.settled_ms
    from jsonb_to_recordset(p_results) as r(
      ref text, release text, commit text, baseline boolean, screen text,
      requests integer, cpu_ms integer, script_kb integer, settled_ms integer)
  -- The same night sent twice (a re-run of the save job) keeps the first.
  on conflict (checked_at, ref, screen) do nothing;
  get diagnostics saved = row_count;

  delete from private.release_speed_results where checked_at < now() - interval '365 days';
  return saved;
end;
$$;

revoke all on function public.record_release_speed(text, timestamptz, jsonb) from public, authenticated;
grant execute on function public.record_release_speed(text, timestamptz, jsonb) to anon;

-- What Admin › Releases draws: every night's results within `days` (at most a year).
create function public.admin_release_speed(days integer default 90)
returns table (
  checked_at timestamptz, ref text, release text, commit text, baseline boolean, screen text,
  requests integer, cpu_ms integer, script_kb integer, settled_ms integer
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators see release speed.' using errcode = '42501';
  end if;
  return query
    select r.checked_at, r.ref, r.release, r.commit, r.baseline, r.screen,
           r.requests, r.cpu_ms, r.script_kb, r.settled_ms
      from private.release_speed_results r
     where r.checked_at > now() - make_interval(days => least(greatest(coalesce(days, 90), 1), 365))
     order by r.checked_at, r.id;
end;
$$;

revoke all on function public.admin_release_speed(integer) from public, anon;
grant execute on function public.admin_release_speed(integer) to authenticated;
