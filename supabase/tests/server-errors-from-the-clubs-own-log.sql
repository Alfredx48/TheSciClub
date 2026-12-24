-- ============================================================================
-- Regression probe: the server error alert (20261224210000)
-- ============================================================================
-- From 2026-12-22 the alert was silently off: it read a copy of Supabase's logs
-- that had been paused. It now reads the club's log. One alert for a bad hour,
-- none again for the same hour or within 2 hours, and an answer that makes no
-- sense neither stops the watch nor alerts. Rolled back: nothing is sent.
-- ============================================================================

\set ON_ERROR_STOP on
begin;

create function pg_temp.answer(said text) returns integer language plpgsql as $$
declare
  asked bigint;
begin
  perform private.watch_server_errors();
  select log_request_id into strict asked from private.watch_settings;
  insert into net._http_response (id, status_code, content, timed_out, created)
    values (asked, 200, said, false, now());
  perform private.watch_server_errors();
  if (select log_request_id from private.watch_settings) is not distinct from asked then
    raise exception 'FAIL: did not ask again after %', said;
  end if;
  return (select count(*) from private.admin_alerts where kind = 'server_errors');
end;
$$;

create function pg_temp.bad(at timestamptz) returns text language sql as $$
  select json_build_object('bad', json_build_object(
    'hour', (extract(epoch from at) * 1000)::bigint, 'failed', 12, 'total', 140))::text;
$$;

do $$
declare
  hour timestamptz := date_trunc('hour', now());
begin
  delete from private.admin_alerts where kind = 'server_errors';
  update private.watch_settings set alerted_hour = null, log_request_id = null;

  assert pg_temp.answer('{"bad":null}') = 0, 'a good answer alerts nobody';
  assert pg_temp.answer('<html>') = 0, 'an answer that makes no sense alerts nobody';
  assert pg_temp.answer(pg_temp.bad(hour - interval '1 hour')) = 1, 'a bad hour alerts once';
  assert (select detail from private.admin_alerts where kind = 'server_errors')
    = '12 of 140 requests', 'the alert has the numbers';
  assert pg_temp.answer(pg_temp.bad(hour)) = 1, 'no second alert within 2 hours';
  update private.admin_alerts set opened_at = now() - interval '3 hours' where kind = 'server_errors';
  assert pg_temp.answer(pg_temp.bad(hour - interval '1 hour')) = 1, 'never twice about one hour';
  assert pg_temp.answer(pg_temp.bad(hour)) = 2, 'a later bad hour alerts after 2 hours';
  assert not has_function_privilege('authenticated', 'private.watch_server_errors()', 'execute'),
    'members cannot run it';
  raise notice 'PASS';
end;
$$;

rollback;
