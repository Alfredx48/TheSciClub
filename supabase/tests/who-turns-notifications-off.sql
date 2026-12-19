-- Run after 20261219100000. All rows are rolled back.
begin;

do $$
declare
  administrator uuid := (select id from public.members where is_admin and status = 'active' limit 1);
  member uuid := (select id from public.members
                   where status = 'active' and not is_admin and email_roundup limit 1);
  before jsonb;
  after jsonb;
  refused boolean := false;
begin
  -- Somebody who is not an administrator is refused.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', member)::text, true);
  begin
    perform public.admin_notification_settings(30);
  exception when insufficient_privilege then
    refused := true;
  end;
  if not refused then
    raise exception 'A member who is not an administrator should be refused';
  end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', administrator)::text, true);
  before := public.admin_notification_settings(30);

  -- Switching the morning roundup off is counted, and kept as a change.
  update public.members set email_roundup = false where id = member;
  after := public.admin_notification_settings(30);

  if (select (s->>'off')::int from jsonb_array_elements(after->'email'->'switches') s
       where s->>'setting' = 'email_roundup')
     <> (select (s->>'off')::int from jsonb_array_elements(before->'email'->'switches') s
          where s->>'setting' = 'email_roundup') + 1 then
    raise exception 'A switch turned off should be counted: % then %', before->'email', after->'email';
  end if;
  if (select (s->>'turnedOff')::int from jsonb_array_elements(after->'email'->'switches') s
       where s->>'setting' = 'email_roundup') < 1
     or after->'email'->>'keptSince' is null then
    raise exception 'The change should be kept: %', after->'email';
  end if;
  if (select count(*) from private.notification_switches
       where member_id = member and setting = 'email_roundup' and not turned_on) <> 1 then
    raise exception 'Exactly one change should be kept';
  end if;

  -- An update that changes no switch keeps nothing.
  update public.members set email_roundup = false where id = member;
  if (select count(*) from private.notification_switches where member_id = member) <> 1 then
    raise exception 'An update that changes no switch should keep nothing';
  end if;

  if (after->>'members')::int < 1 or after->'texts' is null or after->'push' is null
     or after->'mutes' is null then
    raise exception 'Every part should be there: %', after;
  end if;
end $$;

rollback;
