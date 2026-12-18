-- Local only. Exercise actual delivery, including disabled routing and undo.
\set ON_ERROR_STOP on
begin;
set local time zone 'America/Los_Angeles';
create function pg_temp.robot(i int) returns uuid language sql immutable as
$$ select md5('large-delivery-fixture-' || i)::uuid $$;
insert into auth.users(id) select pg_temp.robot(i) from generate_series(1,102) i;
insert into public.members(id,type,status,display_name,phone,birth_date,level_range,state)
select pg_temp.robot(i),'peer',case when i=6 then 'suspended' else 'active' end,
 'Robot '||i, (19998000000+i)::text,'1980-01-01','T1–T6','CA'
from generate_series(1,102) i;
insert into public.chat_threads(id,kind,name) values(pg_temp.robot(0),'group','Local delivery test');
insert into public.chat_thread_members(thread_id,member_id)
select pg_temp.robot(0),pg_temp.robot(i) from generate_series(1,100) i;
update private.chat_delivery_config set token_window='70 minutes';
do $$begin
 if private.chat_delivery_targets(pg_temp.robot(0)) is not null then raise exception 'filtered small group'; end if;
 if has_function_privilege('authenticated','private.chat_delivery_targets(uuid)','execute')
    or has_function_privilege('anon','private.chat_delivery_targets(uuid)','execute') then raise exception 'session leak'; end if;
end$$;
insert into public.chat_thread_members(thread_id,member_id)
select pg_temp.robot(0),pg_temp.robot(i) from generate_series(101,102) i;
insert into public.member_blocks(blocker_id,blocked_id) values(pg_temp.robot(5),pg_temp.robot(1));
insert into auth.sessions(id,user_id,created_at,refreshed_at)
select gen_random_uuid(),pg_temp.robot(i),now()-interval '2 days',
 case when i=3 then now() at time zone 'UTC' end from generate_series(1,102) i;
insert into auth.sessions(id,user_id,created_at)
select gen_random_uuid(),pg_temp.robot(i),now() from unnest(array[1,2,2,5,6]) i;
insert into private.chat_viewing(thread_id,member_id,until)
values(pg_temp.robot(0),pg_temp.robot(4),now()+interval '40 seconds');
create function pg_temp.send_probe(i int) returns void language sql as $$
 insert into public.chat_messages(id,author_id,thread_id,body)
 values(pg_temp.robot(i),pg_temp.robot(1),pg_temp.robot(0),'Local fixture')
$$;
create function pg_temp.audience(i int, op text) returns uuid[] language sql as $$
 select array_agg(split_part(topic,':',2)::uuid order by topic)
 from realtime.messages where event=op and payload->'record'->>'id'=pg_temp.robot(i)::text
 and payload->>'table'='chat_messages'
$$;
select pg_temp.send_probe(201);
do $$declare a uuid[] := pg_temp.audience(201,'INSERT'); begin
 if cardinality(a) is distinct from 4 or not a @> array[pg_temp.robot(1),pg_temp.robot(2),pg_temp.robot(3),pg_temp.robot(4)]
 then raise exception 'unexpected audience %', cardinality(a); end if;
 if not exists (select from public.notifications where member_id=pg_temp.robot(7) and message_id=pg_temp.robot(201))
 then raise exception 'stale session lost durable notification'; end if;
 if exists (
   select from realtime.messages m join public.notifications n on n.id::text=m.payload->'record'->>'id'
    where n.message_id=pg_temp.robot(201) and n.member_id=pg_temp.robot(7) and m.event='notification'
 ) then raise exception 'stale session received a bell frame'; end if;
 if not exists (
   select from realtime.messages m join public.notifications n on n.id::text=m.payload->'record'->>'id'
    where n.message_id=pg_temp.robot(201) and n.member_id=pg_temp.robot(3) and m.event='notification'
 ) then raise exception 'refreshed session lost a bell frame'; end if;
end$$;
update public.chat_messages set removed_at=now() where id=pg_temp.robot(201);
do $$begin
 if not coalesce(pg_temp.robot(7)=any(pg_temp.audience(201,'UPDATE')),false) then raise exception 'lost removal'; end if;
end$$;
update private.chat_delivery_config set token_window=null;
select pg_temp.send_probe(202);
do $$begin
 if cardinality(pg_temp.audience(202,'INSERT')) is distinct from 100 then raise exception 'off switch'; end if;
end$$;
\i supabase/undo/20261218211000.sql
select pg_temp.send_probe(203);
do $$begin
 if cardinality(pg_temp.audience(203,'INSERT')) is distinct from 100 then raise exception 'undo'; end if;
end$$;
rollback;
