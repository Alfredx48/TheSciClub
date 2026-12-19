-- Run after 20261219200000. All rows are rolled back.
begin;

do $$
declare
  administrator uuid := (select id from public.members where is_admin and status = 'active' limit 1);
  member uuid := (select id from public.members where status = 'active' and not is_admin limit 1);
  report jsonb;
  refused boolean := false;
  on_new integer;
begin
  -- Somebody who is not an administrator is refused.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', member)::text, true);
  begin
    perform public.admin_app_versions(30);
  exception when insufficient_privilege then
    refused := true;
  end;
  if not refused then
    raise exception 'A member who is not an administrator should be refused';
  end if;

  -- The member opens an old store app, then a newer one: only the newer counts for them.
  insert into public.member_device_checks (member_id, seen_at, surface, os, app_version)
  values (member, now() - interval '2 days', 'app', 'iOS', '0.0.1 (1)'),
         (member, now() - interval '1 hour', 'app', 'iOS', '9.9.9 (999)');
  insert into public.member_device_checks (member_id, seen_at, surface, os, app_built)
  values (member, now() - interval '3 hours', 'home_screen', 'iOS', '2999-01-01T00:00');

  perform set_config('request.jwt.claims', jsonb_build_object('sub', administrator)::text, true);
  report := public.admin_app_versions(30);

  select (v ->> 'members')::integer into on_new
    from jsonb_array_elements(report -> 'kinds' -> 'ios') v
   where v ->> 'version' = '9.9.9 (999)';
  if on_new is distinct from 1 then
    raise exception 'The newer store app should count once, got %', report -> 'kinds' -> 'ios';
  end if;
  if exists (select 1 from jsonb_array_elements(report -> 'kinds' -> 'ios') v
              where v ->> 'version' = '0.0.1 (1)') then
    raise exception 'The older store app should not count: the member has moved on';
  end if;
  if report -> 'newest' ->> 'ios' is distinct from '9.9.9 (999)' then
    raise exception 'The newest iPhone app should be 9.9.9 (999), got %', report -> 'newest';
  end if;
  if not exists (select 1 from jsonb_array_elements(report -> 'kinds' -> 'home_screen') v
                  where v ->> 'version' = '2999-01-01T00:00' and (v ->> 'members')::integer = 1) then
    raise exception 'The Home Screen release should count, got %', report -> 'kinds' -> 'home_screen';
  end if;
  if (report ->> 'members')::integer < 1 then
    raise exception 'The member should be among those seen';
  end if;
end;
$$;

rollback;
