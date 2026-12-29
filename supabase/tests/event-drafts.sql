-- Run after 20261230000000. Everything is rolled back.
-- Event drafts are for administrators: nobody else reads or changes one, nobody reaches the
-- table itself, a correction is put over the source's words, and an approval ends when the
-- draft changes after it.
begin;

do $$
declare
  admin uuid;
  member uuid;
  draft uuid;
  listed jsonb;
  call text;
begin
  if has_table_privilege('anon', 'public.event_drafts', 'select, insert, update, delete')
     or has_table_privilege('authenticated', 'public.event_drafts', 'select, insert, update, delete')
     or not (select relrowsecurity from pg_class where oid = 'public.event_drafts'::regclass) then
    raise exception 'The table can be reached without the functions';
  end if;
  if has_table_privilege('anon', 'public.event_list_checks', 'select, insert, update, delete')
     or has_table_privilege('authenticated', 'public.event_list_checks', 'select, insert, update, delete')
     or not (select relrowsecurity from pg_class where oid = 'public.event_list_checks'::regclass)
     or has_function_privilege('anon', 'public.admin_event_list_checks()', 'execute') then
    raise exception 'What the agent found missing can be reached without the functions';
  end if;
  if has_function_privilege('anon', 'public.admin_event_drafts()', 'execute')
     or has_function_privilege('anon', 'public.admin_approve_event_drafts(uuid[], boolean)', 'execute')
     or has_function_privilege('anon', 'public.admin_correct_event_draft(uuid, text, text, text)', 'execute')
     or has_function_privilege('anon', 'public.admin_match_event_draft(uuid, boolean)', 'execute') then
    raise exception 'Anonymous clients can reach the drafts';
  end if;
  foreach call in array array['public.event_drafts_to_check(text[], text)',
                              'public.save_event_drafts(jsonb)',
                              'public.save_event_list_checks(jsonb)'] loop
    if has_function_privilege('anon', call, 'execute')
       or has_function_privilege('authenticated', call, 'execute')
       or not has_function_privilege('service_role', call, 'execute') then
      raise exception 'The import''s calls are not the function''s alone: %', call;
    end if;
  end loop;

  select id into strict admin from public.members
   where is_admin and status = 'active' order by created_at limit 1;
  select id into strict member from public.members
   where not is_admin and status = 'active' order by created_at limit 1;
  insert into public.event_drafts (source, external_id, said)
  values ('probe', 'probe:1', jsonb_build_object(
    'title', 'Probe practice', 'start_time', now() + interval '3 days', 'location', 'Old gym'))
  returning id into draft;

  perform set_config('request.jwt.claim.sub', member::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', member)::text, true);
  foreach call in array array[
    'select public.admin_event_drafts()',
    'select public.admin_event_list_checks()',
    format('select public.admin_approve_event_drafts(array[%L]::uuid[], true)', draft),
    format('select public.admin_correct_event_draft(%L, ''title'', ''x'', null)', draft),
    format('select public.admin_match_event_draft(%L, true)', draft)
  ] loop
    begin
      execute call;
      raise exception 'A member could run: %', call using errcode = 'P0001';
    exception when insufficient_privilege then null;
    end;
  end loop;

  perform set_config('request.jwt.claim.sub', admin::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', admin)::text, true);
  perform public.admin_approve_event_drafts(array[draft], true);
  select d into listed from jsonb_array_elements(public.admin_event_drafts()) d
   where d ->> 'id' = draft::text;
  if listed -> 'approved' <> 'true'::jsonb then
    raise exception 'An approval did not count: %', listed;
  end if;

  perform public.admin_correct_event_draft(draft, 'location', 'New gym', 'It moved');
  select d into listed from jsonb_array_elements(public.admin_event_drafts()) d
   where d ->> 'id' = draft::text;
  if listed -> 'now' ->> 'location' <> 'New gym' or listed -> 'said' ->> 'location' <> 'Old gym'
     or listed -> 'corrections' -> 'location' ->> 'by' <> 'person' then
    raise exception 'The correction is not over the source''s words: %', listed;
  end if;
  if listed -> 'approved' <> 'false'::jsonb then
    raise exception 'An approval outlived a change: %', listed;
  end if;

  -- The time somebody types on the review tab is Pacific.
  perform public.admin_correct_event_draft(
    draft, 'start_time', '2099-01-02 15:00 America/Los_Angeles', null);
  select d into listed from jsonb_array_elements(public.admin_event_drafts()) d
   where d ->> 'id' = draft::text;
  if (listed -> 'now' ->> 'start_time')::timestamptz <> '2099-01-02 23:00+00' then
    raise exception 'A Pacific time was not kept as one: %', listed;
  end if;

  -- The import saves: a person's correction stays over the agent's, an unchanged event is not
  -- asked about again, and one no longer given is missing.
  declare
    drafts jsonb := jsonb_build_array(jsonb_build_object(
      'source', 'probe', 'id', 'probe:1', 'key', 'aaaaaaaa', 'hash', 'bbbbbb',
      'said', jsonb_build_object('title', 'Probe practice', 'location', 'Old gym',
                                 'start_time', now() + interval '3 days'),
      'corrections', jsonb_build_object('location', jsonb_build_object('value', 'Agent gym'),
                                        'title', jsonb_build_object('value', 'Agent title')),
      'check', jsonb_build_object('verdict', 'corrected'), 'copy', null));
  begin
    perform public.save_event_drafts(drafts);
    if (select private.event_draft_now(said, corrections) ->> 'location' from public.event_drafts
         where id = draft) <> 'New gym'
       or (select private.event_draft_now(said, corrections) ->> 'title' from public.event_drafts
         where id = draft) <> 'Agent title' then
      raise exception 'The agent replaced a person''s correction, or its own was lost';
    end if;
    if public.event_drafts_to_check(array['probe'], 'aaaaaaaabbbbbb') <> 'none'
       or public.event_drafts_to_check(array['probe'], 'aaaaaaaacccccc') <> 'aaaaaaaa' then
      raise exception 'Changed and unchanged were mixed up';
    end if;
    perform public.event_drafts_to_check(array['probe'], 'ddddddddeeeeee');
    if (select missing_since from public.event_drafts where id = draft) is null then
      raise exception 'An event no longer given is not missing';
    end if;
  end;
end;
$$;

rollback;
