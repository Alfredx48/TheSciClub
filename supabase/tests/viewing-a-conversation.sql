-- A member viewing a conversation gets no bell row, push or dot for it
-- (20261212110000). Run against a database with the migrations applied;
-- everything is rolled back.
--
--   1. chat_viewing: a member of the conversation is marked viewing; somebody
--      outside it is not, and is told nothing.
--   2. A message: no bell row (so no push) for the member viewing; the member
--      not viewing gets theirs, owed a push as before.
--   3. chat_unread_count: the conversation being viewed does not light the
--      dot; once the viewing has run out, it does.
--   4. Leaving with a read mark: the mark moves and the viewing goes.

begin;

do $$
declare
  ann constant uuid := 'a5500000-1212-0000-0000-000000000001';
  ben constant uuid := 'a5500000-1212-0000-0000-000000000002';
  cal constant uuid := 'a5500000-1212-0000-0000-000000000003';
  out_ constant uuid := 'a5500000-1212-0000-0000-000000000004';
  t1  constant uuid := 'a5500000-1212-0000-0000-0000000000aa';
  m1  constant uuid := 'a5500000-1212-0000-0000-0000000000b1';
  rows_ int;
  unread int;
  pushed uuid;
  read_at timestamptz;
begin
  insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state) values
    (ann, 'peer', 'active', 'Probe Ann', '19991212101', '1980-01-01', 'T1–T6', 'CA'),
    (ben, 'peer', 'active', 'Probe Ben', '19991212102', '1980-01-01', 'T1–T6', 'CA'),
    (cal, 'peer', 'active', 'Probe Cal', '19991212103', '1980-01-01', 'T1–T6', 'CA'),
    (out_, 'peer', 'active', 'Probe Out', '19991212104', '1980-01-01', 'T1–T6', 'CA');
  insert into public.chat_threads (id, kind, name) values (t1, 'group', 'Probe Viewing');
  insert into public.chat_thread_members (thread_id, member_id) values (t1, ann), (t1, ben), (t1, cal);

  -- 1. Ben opens the conversation; somebody outside it tries to.
  perform set_config('request.jwt.claims', json_build_object('sub', ben::text, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', ben::text, true);
  set local role authenticated;
  perform public.chat_viewing(t1, true);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', out_::text, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', out_::text, true);
  set local role authenticated;
  perform public.chat_viewing(t1, true);
  reset role;
  select count(*) into rows_ from private.chat_viewing where thread_id = t1;
  if rows_ <> 1 or not exists (select 1 from private.chat_viewing where thread_id = t1 and member_id = ben) then
    raise exception 'FAIL: expected Ben alone viewing, got % rows', rows_;
  end if;

  -- 2. Ann writes.
  insert into public.chat_messages (id, thread_id, author_id, body) values (m1, t1, ann, 'Probe hello');
  select count(*) into rows_ from public.notifications where member_id = ben and tag = 'thread:' || t1::text;
  if rows_ <> 0 then
    raise exception 'FAIL: Ben, viewing, got a bell row';
  end if;
  select n.pushed_message into pushed from public.notifications n
   where n.member_id = cal and n.tag = 'thread:' || t1::text and n.read_at is null;
  if pushed is distinct from m1 then
    raise exception 'FAIL: Cal, not viewing, is not owed the push (pushed_message %)', pushed;
  end if;

  -- 3. Ben's dot: not while viewing; once the viewing has run out, yes.
  perform set_config('request.jwt.claims', json_build_object('sub', ben::text, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', ben::text, true);
  set local role authenticated;
  select public.chat_unread_count() into unread;
  reset role;
  if unread <> 0 then
    raise exception 'FAIL: the conversation Ben is viewing lights the dot (%)', unread;
  end if;
  update private.chat_viewing set until = now() - interval '1 second' where member_id = ben;
  set local role authenticated;
  select public.chat_unread_count() into unread;
  reset role;
  if unread <> 1 then
    raise exception 'FAIL: after the viewing ran out, Ben''s dot is % not 1', unread;
  end if;

  -- 4. Ben leaves, read through the message.
  set local role authenticated;
  perform public.chat_viewing(t1, false, m1);
  reset role;
  select tm.last_read_at into read_at from public.chat_thread_members tm where tm.thread_id = t1 and tm.member_id = ben;
  if read_at is distinct from (select created_at from public.chat_messages where id = m1) then
    raise exception 'FAIL: leaving did not move Ben''s read mark';
  end if;
  if exists (select 1 from private.chat_viewing where member_id = ben) then
    raise exception 'FAIL: leaving left Ben viewing';
  end if;

  insert into private.chat_viewing(thread_id, member_id, until)
    values (t1, ben, clock_timestamp() + interval '30 seconds'),
           (t1, cal, clock_timestamp() + interval '30 seconds');
  perform set_config('sciclub.message_push', 'untouched', true);
  insert into public.chat_messages(thread_id, author_id, body) values (t1, ann, 'All viewing');
  if current_setting('sciclub.message_push') <> 'untouched' then
    raise exception 'FAIL: all viewers still ran notification processing';
  end if;
  update private.chat_viewing set until = now() - interval '1 second' where member_id = ben;
  insert into public.chat_messages(thread_id, author_id, body) values (t1, ann, 'One away');
  if not exists (select 1 from public.notifications where member_id = ben and thread_id = t1) then
    raise exception 'FAIL: expired viewer did not get a notification';
  end if;
  -- Advance twice (including the empty suffix), then rewind. The counters
  -- must agree with the underlying messages even for a backdated insert.
  foreach read_at in array array[now()+interval '1 hour', now()+interval '2 hours',
                                 now()-interval '1 day'] loop
    update public.chat_thread_members set last_read_at=read_at
      where thread_id=t1 and member_id=ben;
    insert into public.chat_messages(thread_id,author_id,body,created_at)
      values(t1,ann,'Counter probe',now()-interval '1 minute');
    if not exists (
      select 1 from private.chat_unread_facts f
       where f.thread_id=t1 and f.member_id=ben and f.read_through=read_at
         and f.unread=(select count(*) from public.chat_messages m
                       where m.thread_id=t1 and m.created_at>read_at
                         and m.author_id is distinct from ben)
    ) then
      raise exception 'FAIL: unread counter disagrees after read through %',read_at;
    end if;
  end loop;
  raise notice 'PASS: viewing skips the bell row and dot; leaving reads and stops viewing';
end;
$$;

rollback;
