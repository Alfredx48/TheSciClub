-- ============================================================================
-- A failed member journey tells the administrators
-- ============================================================================
-- The member journey (admin/member-journey.mjs: a robot signs in, opens Home, a
-- conversation and an event) saved its failures where no page shows them. Now
-- the second failure in a row sends a push, once, and the first pass after it
-- another. One failure alone says nothing: the robot tries again at once.
--
-- Undo: supabase/undo/20261224230000.sql
-- ============================================================================

create or replace function public.record_member_journey(
  p_token text, p_build text, p_steps_ms integer[], p_failed_step integer
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  expected text;
  last_pass bigint;
  failures integer;
  steps constant text[] := array['signing in', 'Home', 'opening a conversation', 'opening an event'];
begin
  select decrypted_secret into expected from vault.decrypted_secrets
    where name = 'member_journey_result_token';
  if expected is null or p_token is null
     or extensions.digest(p_token, 'sha256') <> extensions.digest(expected, 'sha256') then
    raise exception 'Invalid journey report credential.' using errcode = '42501';
  end if;
  if p_steps_ms is null or cardinality(p_steps_ms) not between 1 and 4
     or array_ndims(p_steps_ms) <> 1
     or exists (select from unnest(p_steps_ms) as ms where ms is null or ms not between 0 and 120000)
     or (p_failed_step is not null and p_failed_step not between 1 and 4)
     or cardinality(p_steps_ms) <> coalesce(p_failed_step, 4) then
    raise exception 'Invalid journey result.' using errcode = '22023';
  end if;
  -- The failures since the last run that passed, before this one.
  select max(r.id) into last_pass from private.member_journey_runs r where r.failed_step is null;
  select count(*) into failures from private.member_journey_runs r
   where r.id > coalesce(last_pass, 0);

  insert into private.member_journey_runs (build, steps_ms, failed_step)
  values (p_build, p_steps_ms, p_failed_step);

  if p_failed_step is not null and failures = 1 then
    perform private.alert_admins('journey_failed',
      'The robot member could not get past ' || steps[p_failed_step] || ', twice in a row.');
  elsif p_failed_step is null and failures >= 2 then
    perform private.alert_admins('journey_failed',
      'The robot member can use the app again: every step passed.');
  end if;

  delete from private.member_journey_runs where checked_at < now() - interval '90 days';
  delete from private.admin_incident_acknowledgements where acknowledged_at < now() - interval '365 days';
end;
$$;
