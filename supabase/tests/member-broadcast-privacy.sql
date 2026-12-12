-- ============================================================================
-- Member broadcast channel privacy and trigger payload test (20261208131000)
-- ============================================================================
-- Ann and Ben are active members; Pat is suspended (paused); anon is signed out.
-- Realtime evaluates realtime.messages RLS with realtime.topic() set to the
-- channel before a client may join/hear (SELECT) or broadcast (INSERT) on it.
--
--   1. Triggers on notifications (INSERT + bulk UPDATE) and chat_thread_members
--      (INSERT + authenticated UPDATE of last_read_at) write minimal metadata
--      payloads to member:<ann> with no message/post text.
--   2. Ann hears her own member:<ann> channel, and cannot client-INSERT into it.
--   3. Ben (another active member) is deaf on member:<ann> and cannot INSERT.
--   4. Pat (suspended) is deaf on member:<ann> AND on their own member:<pat>,
--      and cannot INSERT into either.
--   5. anon (signed out) is deaf on member:<ann> and cannot INSERT.
--   6. A malformed topic (member:not-a-uuid) is refused cleanly (no cast error).
--
-- Runs in a single rolled-back transaction (safe on Pro / test stack).
-- ============================================================================

begin;

do $$
declare
  ann constant uuid := 'a5500000-1208-0000-0000-000000000001';
  ben constant uuid := 'a5500000-1208-0000-0000-000000000002';
  pat constant uuid := 'a5500000-1208-0000-0000-000000000003';
  t1  constant uuid := 'a5500000-1208-0000-0000-0000000000aa';
  n1  constant uuid := 'a5500000-1208-0000-0000-0000000000b1';
  n2  constant uuid := 'a5500000-1208-0000-0000-0000000000b2';
  p_ann_notif jsonb;
  p_ann_upd_count int;
  p_ann_tm_ins jsonb;
  p_ann_tm_upd jsonb;
  who record;
  heard int;
  said text;
  actual text := '';
  expected constant text :=
    'ann_own: hears/refused; ' ||
    'ben_ann: deaf/refused; ' ||
    'pat_ann: deaf/refused; ' ||
    'pat_own: deaf/refused; ' ||
    'anon_ann: deaf/refused; ' ||
    'odd: deaf/refused';
begin
  insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state) values
    (ann, 'peer', 'active',    'Probe Ann', '19991208101', '1980-01-01', 'T1–T6', 'CA'),
    (ben, 'peer', 'active',    'Probe Ben', '19991208102', '1980-01-01', 'T1–T6', 'CA'),
    (pat, 'peer', 'suspended', 'Probe Pat', '19991208103', '1980-01-01', 'T1–T6', 'CA');

  -- 1a. Notification inserts emit minimal payload to member:<ann> (and 0 to suspended Pat)
  insert into public.notifications (id, member_id, kind, tag, count) values
    (n1, ann, 'reply', 'probe:1', 1);
  insert into public.notifications (id, member_id, kind, tag, count) values
    (n2, ann, 'like',  'probe:2', 1),
    (gen_random_uuid(), pat, 'reply', 'probe:pat', 1);

  select payload into p_ann_notif
    from realtime.messages
   where topic = 'member:' || ann::text
     and event = 'notification'
     and payload ->> 'id' = n1::text
     and private = true
   limit 1;

  if p_ann_notif is null then
    raise exception 'FAIL: notification INSERT did not broadcast to member:<ann>';
  end if;
  if (select array_agg(k order by k) from jsonb_object_keys(p_ann_notif) k)
     <> array['count', 'id', 'k', 'kind', 'op', 'record', 'table'] then
    raise exception 'FAIL: notification INSERT payload keys unexpected: %', p_ann_notif;
  end if;

  -- 1b. Bulk notification UPDATE (2 rows for ann) coalesces into 1 broadcast
  update public.notifications
     set seen_at = now()
   where member_id = ann and id in (n1, n2);

  select count(*) into p_ann_upd_count
    from realtime.messages
   where topic = 'member:' || ann::text
     and event = 'notification'
     and payload ->> 'op' = 'UPDATE';

  if p_ann_upd_count <> 1 then
    raise exception 'FAIL: expected 1 coalesced notification UPDATE broadcast, got %', p_ann_upd_count;
  end if;

  -- 1c. chat_thread_members INSERT and authenticated UPDATE of last_read_at
  insert into public.chat_threads (id, kind, name) values (t1, 'group', 'Probe Broadcast');
  insert into public.chat_thread_members (thread_id, member_id) values (t1, ann), (t1, ben);

  select payload into p_ann_tm_ins
    from realtime.messages
   where topic = 'member:' || ann::text
     and event = 'thread_member'
     and payload ->> 'op' = 'INSERT'
     and payload ->> 'thread_id' = t1::text
   limit 1;

  if p_ann_tm_ins is null then
    raise exception 'FAIL: chat_thread_members INSERT did not broadcast to member:<ann>';
  end if;

  -- Run chat_mark_thread_read as authenticated Ann to prove SECURITY DEFINER trigger works under RLS
  perform set_config('request.jwt.claims', json_build_object('sub', ann::text, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', ann::text, true);
  set local role authenticated;
  perform public.chat_mark_thread_read(t1);
  reset role;

  select payload into p_ann_tm_upd
    from realtime.messages
   where topic = 'member:' || ann::text
     and event = 'thread_member'
     and payload ->> 'op' = 'UPDATE'
     and payload ->> 'thread_id' = t1::text
   limit 1;

  if p_ann_tm_upd is null then
    raise exception 'FAIL: authenticated chat_mark_thread_read did not broadcast to member:<ann>';
  end if;
  if (select array_agg(k order by k) from jsonb_object_keys(p_ann_tm_upd) k)
     <> array['id', 'k', 'op', 'record', 'table', 'thread_id'] then
    raise exception 'FAIL: thread_member payload keys unexpected: %', p_ann_tm_upd;
  end if;
  -- The time read through rides along (20261212100000), so open receipts
  -- apply it without every phone re-reading the conversation's roster.
  if (select array_agg(k order by k) from jsonb_object_keys(p_ann_tm_upd -> 'record') k)
     <> array['last_read_at', 'member_id', 'thread_id']
     or (p_ann_tm_upd -> 'record' ->> 'last_read_at')::timestamptz is distinct from
        (select last_read_at from public.chat_thread_members where thread_id = t1 and member_id = ann) then
    raise exception 'FAIL: thread_member record lacks the time read through: %', p_ann_tm_upd;
  end if;

  -- 2-6. Privacy matrix on realtime.messages (SELECT + INSERT)
  for who in
    select * from (values
      ('authenticated', ann, 'ann_own',  'member:' || ann::text),
      ('authenticated', ben, 'ben_ann',  'member:' || ann::text),
      ('authenticated', pat, 'pat_ann',  'member:' || ann::text),
      ('authenticated', pat, 'pat_own',  'member:' || pat::text),
      ('anon',          null::uuid, 'anon_ann', 'member:' || ann::text),
      ('authenticated', ann, 'odd',      'member:not-a-uuid')
    ) v(db_role, uid, label, topic)
  loop
    perform set_config('role', who.db_role, true);
    perform set_config(
      'request.jwt.claims',
      case when who.uid is not null
           then json_build_object('sub', who.uid::text, 'role', who.db_role)::text
           else json_build_object('role', who.db_role)::text end,
      true
    );
    perform set_config('request.jwt.claim.sub', coalesce(who.uid::text, ''), true);
    perform set_config('realtime.topic', who.topic, true);

    begin
      select count(*) into heard from realtime.messages where extension = 'broadcast';
    exception when insufficient_privilege then
      heard := 0;
    end;

    begin
      insert into realtime.messages (topic, extension, event, payload, private)
        values (who.topic, 'broadcast', 'notification', jsonb_build_object('op', 'INSERT'), true);
      said := 'allowed';
    exception when others then
      said := 'refused';
    end;

    actual := actual || who.label || ': ' || case when heard > 0 then 'hears' else 'deaf' end
                     || '/' || said || '; ';
  end loop;

  reset role;
  actual := rtrim(actual, '; ');
  if actual <> expected then
    raise exception 'FAIL: expected [%] but got [%]', expected, actual;
  end if;
  raise notice 'PASS: %', actual;
end;
$$;

rollback;
