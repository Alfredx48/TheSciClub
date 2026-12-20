-- Run on a test database. The probe writes nothing after rollback.
-- Release speed results (20261220230000): only the nightly workflow's token writes them, and
-- only those who see the admin site read them.
begin;

select vault.create_secret('release-speed-probe-secret', 'release_speed_result_token')
where not exists (
  select 1 from vault.decrypted_secrets where name = 'release_speed_result_token'
);

do $$
declare
  token text := (select decrypted_secret from vault.decrypted_secrets
                 where name = 'release_speed_result_token');
  results jsonb := '[{"ref":"origin/tests","release":null,"commit":"abc1234","baseline":false,
                      "screen":"Opening Home","requests":14,"cpu_ms":300,"script_kb":420,
                      "settled_ms":2100}]';
  administrator uuid;
begin
  if has_function_privilege('anon', 'public.admin_release_speed(integer)', 'execute')
     or has_function_privilege('authenticated', 'public.record_release_speed(text,timestamptz,jsonb)', 'execute') then
    raise exception 'Release speed functions are open to the wrong role';
  end if;

  begin
    perform public.record_release_speed('wrong-token', now(), results);
    raise exception 'A client saved release speed with the wrong credential';
  exception when insufficient_privilege then null;
  end;

  if public.record_release_speed(token, now(), results) <> 1 then
    raise exception 'The workflow''s results were not saved';
  end if;
  -- The same night sent again keeps the first.
  if public.record_release_speed(token, (select max(checked_at) from private.release_speed_results), results) <> 0 then
    raise exception 'A re-sent night was saved twice';
  end if;

  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.admin_release_speed(30);
    raise exception 'A non-admin read release speed';
  exception when insufficient_privilege then null;
  end;

  select id into strict administrator from public.members where is_admin and status = 'active' limit 1;
  perform set_config('request.jwt.claim.sub', administrator::text, true);
  if not exists (select from public.admin_release_speed(30) where requests = 14) then
    raise exception 'An administrator could not read release speed';
  end if;
end;
$$;

rollback;
