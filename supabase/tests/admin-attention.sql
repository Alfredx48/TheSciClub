-- Run on a test database. The probe writes nothing after rollback.
begin;

-- What the administrators are told, kept here instead of sent. Rolled back.
create temp table told (body text);
grant all on told to public;
create or replace function private.alert_admins(p_kind text, p_text text)
returns void language sql security definer as $$ insert into pg_temp.told values (p_text) $$;
delete from private.member_journey_runs;

select vault.create_secret('journey-probe-secret', 'member_journey_result_token')
where not exists (
  select 1 from vault.decrypted_secrets where name = 'member_journey_result_token'
);
do $$
begin
  if has_function_privilege('anon', 'public.admin_attention()', 'execute')
     or has_function_privilege('anon', 'public.admin_acknowledge_incident(text)', 'execute') then
    raise exception 'Anonymous clients can access the attention queue';
  end if;

  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.admin_attention();
    raise exception 'A non-admin read the attention queue';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_acknowledge_incident('alert:1');
    raise exception 'A non-admin acknowledged an incident';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.record_member_journey('wrong-token', null, array[50], 1);
    raise exception 'A client reported a run with the wrong credential';
  exception when insufficient_privilege then null;
  end;
end;
$$;

do $$
declare
  token text := (select decrypted_secret from vault.decrypted_secrets
                 where name = 'member_journey_result_token');
  first_incident text;
  second_incident text;
  administrator uuid;
begin
  perform public.record_member_journey(token, null, array[100, 200], 2);
  if exists (select from told) then raise exception 'One failure alone sent a push'; end if;
  select incident into strict first_incident
    from private.current_admin_incidents() where kind = 'journey_failed';

  perform public.record_member_journey(token, null, array[150, 250], 2);
  perform public.record_member_journey(token, null, array[150, 250], 2);
  if (select count(*) from told where body like '%past Home, twice%') <> 1
     or (select count(*) from told) <> 1 then
    raise exception 'Failures in a row did not send exactly one push';
  end if;
  select incident into strict second_incident
    from private.current_admin_incidents() where kind = 'journey_failed';

  if first_incident is distinct from second_incident then
    raise exception 'Repeated journey failure opened a new incident';
  end if;

  select id into strict administrator from public.members where is_admin and status = 'active' limit 1;
  perform set_config('request.jwt.claim.sub', administrator::text, true);
  perform public.admin_acknowledge_incident(first_incident);
  if not exists (
    select from jsonb_array_elements(public.admin_attention()->'incidents') i
    where i->>'incident' = first_incident and i->>'acknowledged_at' is not null
  ) then
    raise exception 'The administrator acknowledgement did not persist';
  end if;

  perform public.record_member_journey(token, null, array[50, 100, 200, 100], null);
  perform public.record_member_journey(token, null, array[50, 100, 200, 100], null);
  if (select count(*) from told) <> 2 then
    raise exception 'Recovering did not send exactly one push';
  end if;
  if exists (select from private.current_admin_incidents() where kind = 'journey_failed') then
    raise exception 'A successful journey did not close the incident';
  end if;

  perform public.record_member_journey(token, null, array[120, 200], 2);
  select incident into strict second_incident
    from private.current_admin_incidents() where kind = 'journey_failed';
  if first_incident = second_incident then
    raise exception 'A fresh failure reused a previous incident';
  end if;
end;
$$;

-- A failed journey tells the one administrator named, and all of them when that
-- person cannot be told; other alerts always tell them all.
do $$
declare
  secret text;
  one uuid := (select id from public.members where is_admin and status = 'active' order by id limit 1);
  other uuid := (select id from public.members where not is_admin and status = 'active' order by id limit 1);
  journey constant jsonb := '{"kind": "journey_failed", "text": "x"}';
begin
  perform vault.create_secret('push-probe-secret', 'push_notify_secret')
    where not exists (select from vault.decrypted_secrets where name = 'push_notify_secret');
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'push_notify_secret';
  delete from public.push_subscriptions;
  update public.members set is_admin = true where id = other;
  insert into public.push_subscriptions (member_id, endpoint, p256dh, auth) values
    (one, 'https://fcm.googleapis.com/fcm/send/journey-probe-one', repeat('k', 87), repeat('a', 22)), (other, 'https://fcm.googleapis.com/fcm/send/journey-probe-other', repeat('k', 87), repeat('a', 22));

  if (select count(*) from public.push_admin_alert_owed(secret, journey)) <> 2 then
    raise exception 'With nobody named, not every administrator was told';
  end if;
  update private.watch_settings set journey_alert_member = one;
  if (select array_agg(o.endpoint) from public.push_admin_alert_owed(secret, journey) o)
     is distinct from array['https://fcm.googleapis.com/fcm/send/journey-probe-one'] then
    raise exception 'The journey told somebody besides the administrator named';
  end if;
  if (select count(*) from public.push_admin_alert_owed(secret, '{"kind": "app_down"}')) <> 2 then
    raise exception 'Another alert did not tell every administrator';
  end if;
  delete from public.push_subscriptions where member_id = one;
  if (select count(*) from public.push_admin_alert_owed(secret, journey)) <> 1 then
    raise exception 'Naming somebody with no device left nobody told';
  end if;
end;
$$;

-- Checks that stop coming send one push, and none while the hourly start is off.
do $$
declare
  silent bigint;
begin
  delete from told;
  delete from private.member_journey_runs;
  delete from vault.secrets where name = 'geocode_github_token';
  insert into private.member_journey_runs (checked_at, steps_ms)
    values (now() - interval '3 hours 30 minutes', array[1, 1, 1, 1]) returning id into silent;
  update private.watch_settings set journey_target = null;
  perform private.start_member_journey();
  if exists (select from told) then raise exception 'A journey switched off sent a push'; end if;
  update private.watch_settings set journey_target = 'tests';
  perform private.start_member_journey();
  update private.member_journey_runs set checked_at = now() - interval '4 hours 30 minutes' where id = silent;
  perform private.start_member_journey();
  if (select count(*) from told) <> 1 then
    raise exception 'Checks that stopped did not send exactly one push';
  end if;
end;
$$;

rollback;
