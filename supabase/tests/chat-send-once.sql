-- Synthetic local fixture only. Exercise the API with caller privileges.
\set ON_ERROR_STOP on
begin;
create function pg_temp.key(i int) returns uuid language sql immutable as
$$ select md5('chat-send-once-test-'||i)::uuid $$;
insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at)
select pg_temp.key(i),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
  'retry-'||i||'@example.invalid',now() from generate_series(1,3) i;
insert into public.members(id,type,status,display_name,phone,birth_date,level_range,state)
select pg_temp.key(i),'peer','active','Robot '||i,(19996000000+i)::text,'1980-01-01','T1–T6','CA'
from generate_series(1,3) i;
insert into public.chat_threads(id,kind,name) values(pg_temp.key(0),'group','Retry fixture');
insert into public.chat_thread_members(thread_id,member_id)
select pg_temp.key(0),pg_temp.key(i) from generate_series(1,2)i;
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub',pg_temp.key(1),'role','authenticated')::text,true);
do $$
declare saved uuid;
begin
  select id into strict saved from public.chat_send_once(auth.uid(),pg_temp.key(0),pg_temp.key(4),'Hello','{}',null,null);
  assert (select id from public.chat_send_once(auth.uid(),pg_temp.key(0),pg_temp.key(4),'Hello','{}',null,null))=saved;
  begin
    perform public.chat_send_once(auth.uid(),pg_temp.key(0),pg_temp.key(4),'Changed','{}',null,null);
    raise exception 'Changed content accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.chat_send_once(pg_temp.key(2),pg_temp.key(0),pg_temp.key(4),'Hello','{}',null,null);
    raise exception 'Spoofed author accepted';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.key(3),'role','authenticated')::text,true);
  assert not exists(select from private.chat_send_keys);
  begin
    perform public.chat_send_once(auth.uid(),pg_temp.key(0),pg_temp.key(4),'Hello','{}',null,null);
    raise exception 'Nonmember accepted';
  exception when insufficient_privilege then null; end;
end$$;
reset role;
do $$begin
  assert (select count(*)=1 from public.chat_messages where thread_id=pg_temp.key(0));
  assert (select count(*)=1 and max(count)=1 from public.notifications where thread_id=pg_temp.key(0));
end$$;
update private.chat_send_keys set created_at=now()-interval '3 days' where author_id=pg_temp.key(1);
select public.notifications_forget();
do $$begin
  assert not exists(select from private.chat_send_keys where author_id=pg_temp.key(1));
  assert exists(select from public.chat_messages where thread_id=pg_temp.key(0));
end$$;
rollback;
