-- Run after 20261205200000. Everything is rolled back.
-- App feedback is assigned by an administrator, to an active administrator or to nobody. The
-- one it is assigned to is told in a direct chat by whoever assigned it, with a link to it on
-- the admin site: not when they take it themselves, nor twice, nor when it is taken off them.
begin;

do $$
declare
  first_admin uuid;
  second_admin uuid;
  member uuid;
  room text;
  topic uuid;
  given record;
  thread uuid;
  sent text;
  messages integer;
  listed record;
begin
  if has_function_privilege('anon', 'public.admin_assign_app_feedback(uuid, uuid)', 'execute')
     or has_function_privilege('anon', 'public.admin_app_feedback_assigned()', 'execute')
     or has_function_privilege('anon', 'public.admin_app_feedback_people()', 'execute') then
    raise exception 'Anonymous clients can reach the assigning';
  end if;

  -- Two administrators and a member who is not one.
  select id into strict first_admin from public.members
   where is_admin and status = 'active' order by created_at limit 1;
  select id into strict second_admin from public.members
   where status = 'active' and id <> first_admin order by is_admin desc, created_at limit 1;
  select id into strict member from public.members
   where not is_admin and status = 'active' and id not in (first_admin, second_admin) limit 1;
  update public.members set is_admin = true, display_name = 'Zebedee Probe' where id = first_admin;
  update public.members set is_admin = true, display_name = 'Quillon Probe' where id = second_admin;

  -- A piece of feedback: a topic in the App Feedback room.
  select private.app_feedback_room_ids() into room limit 1;
  if room is null then
    raise exception 'RESULT skipped: this database has no App Feedback room';
  end if;
  insert into public.chat_topics (room_id, author_id, title)
  values (room, member, '  The   map will not open  ')
  returning id into topic;

  -- A member who is not an administrator: assigns nothing, reads nothing.
  perform set_config('request.jwt.claim.sub', member::text, true);
  begin
    perform public.admin_assign_app_feedback(topic, first_admin);
    raise exception 'A member assigned feedback';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_app_feedback_assigned();
    raise exception 'A member read who feedback is assigned to';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_app_feedback_people();
    raise exception 'A member read who feedback can be assigned to';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', first_admin::text, true);

  -- Not to somebody who is not an administrator.
  begin
    perform public.admin_assign_app_feedback(topic, member);
    raise exception 'Feedback was assigned to a member who is not an administrator';
  exception when invalid_parameter_value then null;
  end;

  -- Only administrators are offered, the reader marked.
  if exists (select 1 from public.admin_app_feedback_people() p where p.member_id = member)
     or not exists (select 1 from public.admin_app_feedback_people() p
                     where p.member_id = first_admin and p.me)
     or not exists (select 1 from public.admin_app_feedback_people() p
                     where p.member_id = second_admin and not p.me) then
    raise exception 'The people offered are not the administrators';
  end if;

  -- Zebedee takes it: theirs, and nobody is told.
  select * into strict given from public.admin_assign_app_feedback(topic, first_admin);
  if given.assigned_name <> 'Zebedee Probe' or given.told then
    raise exception 'Taking it oneself went wrong: %', given;
  end if;

  -- Zebedee gives it to Quillon: Quillon is told, in their direct chat, by Zebedee, with the
  -- title and the link.
  select * into strict given from public.admin_assign_app_feedback(topic, second_admin);
  if given.assigned_name <> 'Quillon Probe' or not given.told then
    raise exception 'Quillon was not told: %', given;
  end if;
  select t.id into strict thread from public.chat_threads t
   where t.direct_key = least(first_admin, second_admin)::text || ':' || greatest(first_admin, second_admin)::text;
  select m.body into strict sent from public.chat_messages m
   where m.thread_id = thread and m.author_id = first_admin
     and m.body like '%/feedback/' || left(topic::text, 8);
  if sent not like 'App feedback assigned to you: “The map will not open”%'
     or sent not like '%Read and answer it on the admin site: https://admin.thesciclub.com/feedback/' || left(topic::text, 8) then
    raise exception 'The chat message does not say what, or where: %', sent;
  end if;

  -- Given to Quillon again: still theirs, not told twice.
  select * into strict given from public.admin_assign_app_feedback(topic, second_admin);
  if given.told then
    raise exception 'Quillon was told twice';
  end if;
  select count(*) into messages from public.chat_messages m
   where m.thread_id = thread and m.body like '%/feedback/' || left(topic::text, 8);
  if messages <> 1 then
    raise exception 'One assignment sent % messages', messages;
  end if;

  -- Listed: Quillon's, given by Zebedee; not the reader's own.
  select * into strict listed from public.admin_app_feedback_assigned() a where a.topic_id = topic;
  if listed.assigned_name <> 'Quillon Probe' or listed.mine
     or listed.assigned_by_name <> 'Zebedee Probe' or listed.assigned_at is null then
    raise exception 'The list does not say whose it is: %', listed;
  end if;
  -- Its status is as it was: assigning is not triage.
  if (select f.status from public.app_feedback_triage f where f.topic_id = topic) <> 'new' then
    raise exception 'Assigning changed the status';
  end if;

  -- Taken off Quillon: nobody's, nobody told, no longer listed.
  select * into strict given from public.admin_assign_app_feedback(topic, null);
  if given.assigned_name is not null or given.told then
    raise exception 'Taking it off somebody went wrong: %', given;
  end if;
  if exists (select 1 from public.admin_app_feedback_assigned() a where a.topic_id = topic) then
    raise exception 'Feedback taken off somebody is still listed as theirs';
  end if;
  select count(*) into messages from public.chat_messages m
   where m.thread_id = thread and m.body like '%/feedback/' || left(topic::text, 8);
  if messages <> 1 then
    raise exception 'Taking it off sent a message';
  end if;

  -- Something that is not feedback cannot be assigned.
  begin
    perform public.admin_assign_app_feedback(gen_random_uuid(), second_admin);
    raise exception 'Something that is not feedback was assigned';
  exception when no_data_found then null;
  end;

  raise exception 'RESULT ok: members refused; only administrators offered and assigned; taking it oneself tells nobody; giving it tells them once in a direct chat with the title and the link; listed with who gave it; status untouched; taken off, nobody told';
end;
$$;

rollback;
