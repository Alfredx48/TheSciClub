-- Undo 20261224230000_a_failed_member_journey_tells_the_administrators.sql:
-- results are saved and nobody is told, as 20261122100000 left it.

create or replace function public.record_member_journey(
  p_token text, p_build text, p_steps_ms integer[], p_failed_step integer
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  expected text;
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
  insert into private.member_journey_runs (build, steps_ms, failed_step)
  values (p_build, p_steps_ms, p_failed_step);

  delete from private.member_journey_runs where checked_at < now() - interval '90 days';
  delete from private.admin_incident_acknowledgements where acknowledged_at < now() - interval '365 days';
end;
$$;
