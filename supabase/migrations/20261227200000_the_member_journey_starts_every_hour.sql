-- ============================================================================
-- The member journey starts every hour
-- ============================================================================
-- GitHub ran its half-hourly schedule three to six times a day, hours apart.
-- The database's own clock now starts it, the way it starts address lookups
-- (20261026000000), with the same two vault secrets: geocode_github_repo and
-- geocode_github_token (Actions: read and write on that repository).
--
-- Off until private.watch_settings.journey_target says which site this project
-- is, and off again when it is cleared, as during an App Store review:
--   update private.watch_settings set journey_target = 'live';  -- or 'tests'
--
-- An expired token or a broken workflow would stop the checks without a word,
-- so three hours without a result sends one push. The hourly run finds the
-- last result between three and four hours old only once.
--
-- Undo: supabase/undo/20261227200000.sql
-- ============================================================================

alter table private.watch_settings
  add column journey_target text check (journey_target in ('live', 'tests'));

create or replace function private.start_member_journey()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target text := (select w.journey_target from private.watch_settings w);
  last_result timestamptz := (select max(r.checked_at) from private.member_journey_runs r);
  repo text;
  token text;
begin
  if target is null then
    return;
  end if;
  if last_result <= now() - interval '3 hours' and last_result > now() - interval '4 hours' then
    perform private.alert_admins('journey_failed',
      'The robot member has not checked the app for 3 hours. The app may be fine: look at Member journey in GitHub Actions.');
  end if;

  select s.decrypted_secret into repo
    from vault.decrypted_secrets s where s.name = 'geocode_github_repo';
  select s.decrypted_secret into token
    from vault.decrypted_secrets s where s.name = 'geocode_github_token';
  if coalesce(token, '') = '' or coalesce(repo, '') !~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$' then
    return;
  end if;
  perform net.http_post(
    url := 'https://api.github.com/repos/' || repo || '/actions/workflows/member-journey.yml/dispatches',
    body := jsonb_build_object(
      'ref', case target when 'live' then 'main' else 'tests' end,
      'inputs', jsonb_build_object('target', target)
    ),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || token,
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'thesciclub-journey',
      'Content-Type', 'application/json'
    ),
    timeout_milliseconds := 10000
  );
end;
$$;

revoke all on function private.start_member_journey() from public, anon, authenticated;

select cron.schedule('start-member-journey', '22 * * * *', 'select private.start_member_journey()');
