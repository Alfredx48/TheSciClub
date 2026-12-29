-- Run after 20261229180000. Everything is rolled back.
-- New app feedback tells the administrators named, and nobody else: not whoever wrote it, not
-- somebody who is no longer an administrator, and never who wrote it.
begin;

create temporary table told (key jsonb);
create or replace function public.push_notify_send(p_event text, p_key jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_event = 'admin_alert' then insert into pg_temp.told values (p_key); end if;
end;
$$;

do $$
declare
  secret text;
  people uuid[];
  room text;
  topic uuid;
  about jsonb;
  owed record;
begin
  if has_table_privilege('authenticated', 'private.app_feedback_watchers', 'select')
     or has_function_privilege('authenticated', 'public.push_admin_alert_owed(text, jsonb)', 'execute') then
    raise exception 'A member can read who is told';
  end if;
  select s.decrypted_secret into secret
    from vault.decrypted_secrets s where s.name = 'push_notify_secret';
  if secret is null then
    secret := 'probe';
    perform vault.create_secret(secret, 'push_notify_secret');
  end if;

  -- Three administrators with a phone each: the first two are named.
  select array_agg(m.id) into people from (
    select id from public.members where status = 'active' and type <> 'organization'
     order by created_at limit 3) m;
  if cardinality(people) < 3 then
    raise exception 'RESULT skipped: this database has fewer than three members';
  end if;
  update public.members set is_admin = true where id = any (people);
  delete from public.push_subscriptions;
  insert into public.push_subscriptions (member_id, endpoint, p256dh, auth)
  select p, 'https://fcm.googleapis.com/fcm/send/feedback-probe-' || n, repeat('k', 87), repeat('a', 22)
    from unnest(people) with ordinality u(p, n);
  delete from private.app_feedback_watchers;

  select private.app_feedback_room_ids() into room limit 1;
  if room is null then
    raise exception 'RESULT skipped: this database has no App Feedback room';
  end if;
  perform set_config('request.jwt.claim.sub', people[3]::text, true);

  -- Nobody named: nobody told.
  insert into public.chat_topics (room_id, author_id, title) values (room, people[3], 'Nobody hears');
  if exists (select from told) then raise exception 'Told with nobody named'; end if;

  insert into private.app_feedback_watchers values (people[1]), (people[2]);

  -- Another room's topic is not feedback.
  insert into public.chat_topics (room_id, author_id, title)
  select r.id, people[3], 'Not feedback' from public.chat_rooms r
   where r.id not in (select private.app_feedback_room_ids()) limit 1;
  if exists (select from told) then raise exception 'Another room told them'; end if;

  -- Filed: both are told, not the third, with the title and the link and no name.
  insert into public.chat_topics (room_id, author_id, title)
  values (room, people[3], '  The   map will not open ') returning id into topic;
  select t.key into strict about from told t;
  if (select count(*) from public.push_admin_alert_owed(secret, about)) <> 2
     or exists (select from public.push_admin_alert_owed(secret, about) o where o.endpoint like '%-3') then
    raise exception 'Not told to exactly the two who are named';
  end if;
  select * into owed from public.push_admin_alert_owed(secret, about) limit 1;
  if owed.body <> 'New app feedback: The map will not open' or owed.actor_name is not null
     or owed.url <> 'https://admin.thesciclub.com/feedback/' || left(topic::text, 8) then
    raise exception 'It says or opens the wrong thing: %', owed;
  end if;

  -- One no longer an administrator is not told.
  update public.members set is_admin = false where id = people[2];
  if (select array_agg(o.endpoint) from public.push_admin_alert_owed(secret, about) o)
     is distinct from array['https://fcm.googleapis.com/fcm/send/feedback-probe-1'] then
    raise exception 'Somebody who is not an administrator was told';
  end if;

  -- Their own, anonymous or not, is not news to whoever wrote it.
  delete from told;
  perform set_config('request.jwt.claim.sub', people[1]::text, true);
  insert into public.chat_topics (room_id, author_id, title, anonymous)
  values (room, null, 'My own, unnamed', true);
  select t.key into strict about from told t;
  if exists (select from public.push_admin_alert_owed(secret, about)) then
    raise exception 'Whoever wrote it was told of their own';
  end if;

  -- The other alerts still go to every administrator.
  if (select count(*) from public.push_admin_alert_owed(secret, '{"kind": "app_down"}')) <> 2 then
    raise exception 'Another alert changed who it tells';
  end if;

  raise exception 'RESULT ok: only the administrators named are told, with the title and the link and no name; nobody named, nobody told; not their own; other alerts unchanged';
end;
$$;

rollback;
