-- Run after 20261212113000 on local Supabase. All fixtures roll back.
\set ON_ERROR_STOP on
begin;
insert into public.members (id,type,status,display_name,phone,birth_date,level_range,state)
select md5('details-member'||i)::uuid,'peer', case when i=4 then 'suspended' else 'active' end,
       'Tester '||i,'1999010170'||i,'1980-01-01','T1–T6','CA' from generate_series(1,4) i;
insert into public.chat_threads(id,kind,name,direct_key) values
  (md5('details-group')::uuid,'group','Test group',null),
  (md5('details-direct')::uuid,'direct',null,'details:1:2');
insert into public.chat_thread_members(thread_id,member_id)
select md5('details-'||kind)::uuid,md5('details-member'||i)::uuid
from (values ('group',1),('group',2),('group',4),('direct',1),('direct',2)) t(kind,i);
insert into public.chat_messages(thread_id,author_id,body)
values (md5('details-group')::uuid,md5('details-member2')::uuid,'Invisible after block');

set local role authenticated;
do $$
declare
  g uuid := md5('details-group')::uuid;
  d uuid := md5('details-direct')::uuid;
begin
  if has_function_privilege('anon','public.chat_thread_details(uuid)','execute') then
    raise exception 'anonymous access';
  end if;
  for i in 1..4 loop
    perform set_config('request.jwt.claim.sub', md5('details-member'||i)::uuid::text, true);
    if (select count(*) from public.chat_thread_details(g)) <> (case when i<=2 then 1 else 0 end)
       or exists(select from public.chat_thread_details(null))
       or exists(select * from public.chat_thread_details(g) except select * from public.chat_my_threads() where id=g)
       or exists(select * from public.chat_my_threads() where id=d except select * from public.chat_thread_details(d))
    then raise exception 'thread visibility mismatch for %',i; end if;
  end loop;
end;
$$;
reset role;
insert into public.member_blocks(blocker_id,blocked_id)
values (md5('details-member2')::uuid,md5('details-member1')::uuid);
set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claim.sub',md5('details-member1')::uuid::text,true);
  if exists(select * from public.chat_thread_details(md5('details-direct')::uuid) except select * from public.chat_my_threads())
     or not exists(select from public.chat_thread_details(md5('details-group')::uuid)
                   where last_body is null and last_author_id is null and not unread)
  then raise exception 'blocked conversation or message visible'; end if;
  perform set_config('request.jwt.claim.sub',md5('details-member2')::uuid::text,true);
  if exists(select from public.chat_thread_details(md5('details-direct')::uuid)) then
    raise exception 'direct conversation visible to blocker';
  end if;
end;
$$;
rollback;
