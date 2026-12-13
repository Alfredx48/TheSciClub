#!/usr/bin/env bash
# SQL-only reproduction of four active readers/senders in one seven-person group.
# Clone only schema, never data, from the local stack. Do not connect to a URL.
set -euo pipefail
cd "$(dirname "$0")/../.."
db=sci_group_test_$$
container=supabase_db_thesciclub
local_sql() {
  docker exec -i "$container" psql -Xq -v ON_ERROR_STOP=1 -U supabase_admin -d "$db" "$@"
}
docker exec "$container" createdb -U supabase_admin -O postgres "$db"
trap 'docker exec "$container" dropdb -U supabase_admin "$db"' EXIT
docker exec "$container" pg_dump -U supabase_admin -s --no-publications \
  -n public -n private -n auth -n realtime -n extensions -n storage postgres |
  sed -e '/^CREATE SCHEMA public;/d' \
      -e '/^CREATE SCHEMA extensions;/a CREATE EXTENSION citext schema extensions; CREATE EXTENSION pgcrypto schema extensions; CREATE EXTENSION unaccent schema extensions;' |
  local_sql -1
# Some local stacks have the earlier per-member event names.
local_sql -U postgres <supabase/migrations/20261210010000_live_chat_by_member_broadcast.sql
local_sql -U postgres <supabase/migrations/20261212100000_a_read_marks_live_update_carries_its_time.sql
local_sql -U postgres <supabase/migrations/20261212110000_a_member_viewing_a_conversation_gets_no_push_or_dot_for_it.sql
local_sql -U postgres <supabase/undo/20261212120000.sql
local_sql -c 'create schema if not exists vault; create table if not exists vault.decrypted_secrets(name text, decrypted_secret text); grant usage on schema vault to postgres; grant select on vault.decrypted_secrets to postgres;'
local_sql <<'SQL'
insert into public.members (id,type,status,display_name,phone,birth_date,level_range,state)
select md5('sender'||i)::uuid,'peer','active','Tester '||i,'1999004170'||i,'1980-01-01','T1–T6','CA' from generate_series(1,8) i;
insert into public.chat_threads (id,kind,name)
select md5('group'||i)::uuid,'group','Test group '||i from generate_series(1,40) i;
insert into public.chat_thread_members(thread_id,member_id)
select md5('group'||i)::uuid,md5('sender'||j)::uuid from generate_series(1,40) i cross join generate_series(1,7) j;
insert into public.chat_messages(thread_id,author_id,body)
select md5('group'||i)::uuid,md5('sender7')::uuid,'Seed' from generate_series(1,40) i;
analyze public.chat_thread_members;
analyze public.chat_threads;
analyze public.chat_messages;
SQL
# Install the candidate even when the local stack has not applied it yet.
local_sql -c 'drop function if exists public.chat_thread_details(uuid)'
local_sql -U postgres <supabase/migrations/20261212113000_chat_thread_details.sql
local_sql -U postgres <supabase/migrations/20261212120000_the_chat_dot_reads_each_rule_once.sql
# Exercise the other shared counters in the same disposable database.
for version in 150000 160000 161000 170000 180000 220000 230000; do
  for file in supabase/migrations/20261212"${version}"_*.sql; do
    [[ -f "$file" ]] || exit 1
    local_sql -U postgres -1 <"$file"
  done
done
for phase in before counters; do
  read="chat_thread_details(md5('group1')::uuid)"
  echo "$phase"
  if [[ "$phase" == counters ]]; then
    local_sql -1 -U postgres <supabase/migrations/20261212190000_the_chat_dot_reads_only_conversations_with_something_new.sql
    local_sql -1 -U postgres <supabase/migrations/20261213010000_home_reads_keep_their_plans.sql
    local_sql -1 -U postgres <supabase/migrations/20261213020000_home_and_chat_planning.sql
    local_sql -1 -U postgres <supabase/migrations/20261213030000_reuse_badge_query_plans.sql
  fi
  sed "s/THREAD_READ/$read/" <<'SQL' | docker exec -i "$container" pgbench -U postgres -n -c 4 -t 10 -r -f - "$db"
\set sender :client_id + 1
set role authenticated;
select set_config('request.jwt.claim.sub',md5('sender'||:sender)::uuid::text,false);
select * from public.THREAD_READ;
select * from public.chat_messages where thread_id=md5('group1')::uuid order by created_at desc,id desc limit 101;
select public.chat_send_typing(md5('group1')::uuid,'typing');
insert into public.chat_messages(thread_id,author_id,body) values(md5('group1')::uuid,auth.uid(),'Test send') returning quote_literal(id) as msg \gset
select public.chat_mark_thread_read_through(md5('group1')::uuid, :msg::uuid);
select * from public.my_badge_counts();
SQL
done
local_sql <<'SQL'
do $$
begin
  if exists (
    select 1 from public.chat_thread_members tm
    left join private.chat_unread_facts f using(thread_id,member_id)
    where f.read_through is distinct from tm.last_read_at or f.unread is distinct from
      (select count(*) from public.chat_messages m where m.thread_id=tm.thread_id
         and m.created_at>tm.last_read_at and m.author_id is distinct from tm.member_id)
  ) then raise exception 'Unread counts diverged'; end if;
  if (select count(*) from public.chat_messages where body='Test send') <> 80
    or (select count(distinct author_id) from public.chat_messages where body='Test send') <> 4
    or exists (
      select m.id
        from public.chat_messages m
        left join realtime.messages r
          on r.payload->>'table' = 'chat_messages'
         and r.payload->'record'->>'id' = m.id::text
       where m.body = 'Test send'
       group by m.id
      having count(distinct r.topic) <> 7
          or not bool_and(r.private)
          or bool_or(r.payload::text like '%Test send%')
          or bool_or(r.topic = 'member:' || md5('sender8')::uuid::text)
    ) then
    raise exception 'Expected four senders, 80 messages and private broadcast delivery';
  end if;
end;
$$;
SQL

local_sql <<'SQL'
insert into public.chat_rooms(id,name,description,category,sort_order,opened_at)
values ('probe-counters','Probe counters','Synthetic.','Life',9999,now());
insert into public.chat_topics(id,room_id,title,author_id)
values(md5('topic')::uuid,'probe-counters','Synthetic topic',md5('sender7')::uuid);
insert into public.chat_posts(id,topic_id,author_id,body)
values(md5('post')::uuid,md5('topic')::uuid,md5('sender7')::uuid,'Synthetic post');
SQL
docker exec -i "$container" pgbench -U postgres -n -c 4 -t 8 -r -f - "$db" <<'SQL'
\set sender :client_id + 1
insert into public.chat_post_views(post_id,member_id) values(md5('post')::uuid,md5('sender'||:sender)::uuid) on conflict do nothing;
insert into public.chat_post_likes(post_id,member_id) values(md5('post')::uuid,md5('sender'||:sender)::uuid);
delete from public.chat_post_likes where post_id=md5('post')::uuid and member_id=md5('sender'||:sender)::uuid;
SQL
local_sql <<'SQL'
do $$
begin
  if exists (select from private.home_totals_drift())
    or (select sum(view_count) from private.chat_room_stat_shards where room_id='probe-counters') is distinct from 4::numeric
    or (select count(*) from private.chat_topic_seen where topic_id=md5('topic')::uuid)<>4
    or private.chat_topic_rank(md5('topic')::uuid,null) is distinct from
      (select (extract(epoch from t.last_post_at)/3600.0)::double precision from public.chat_topics t where id=md5('topic')::uuid)
    then raise exception 'Concurrent room or Home counters diverged'; end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub',md5('sender1')::uuid::text,false);
select 1/(case when (select view_count from public.chat_post_view_counts(array[md5('post')::uuid]))=4 then 1 else 0 end);
select count(*) from public.home_topics_ranked(40);
select jsonb_array_length(public.home_feed('all','ranking',40));
SQL

# A reader racing an insert must see it or be seen by it. Exercise both
# advisory lock orders together with rank and preview updates on the same topic.
docker exec -i "$container" pgbench -U postgres -n -c 4 -t 4 -r -f - "$db" <<'SQL'
\set sender :client_id + 1
\if :sender = 1
insert into public.chat_posts(topic_id,author_id,body) values(md5('topic')::uuid,md5('sender1')::uuid,'Reply');
\elif :sender = 2
insert into public.chat_post_likes(post_id,member_id) values(md5('post')::uuid,md5('sender2')::uuid);
delete from public.chat_post_likes where post_id=md5('post')::uuid and member_id=md5('sender2')::uuid;
\else
insert into public.chat_topic_reads(topic_id,member_id,last_read_at) values(md5('topic')::uuid,md5('sender'||:sender)::uuid,now()+interval '1 day') on conflict(topic_id,member_id) do update set last_read_at=excluded.last_read_at;
\endif
SQL
local_sql <<'SQL'
do $$
begin
  if exists (select from private.home_reply_previews_drift())
     or exists (select from private.home_totals_drift())
     or (select count(*) from public.chat_posts where body='Reply') <> 4
     or (select count(*) from private.chat_post_seen s join public.chat_posts p on p.id=s.post_id
          where p.body='Reply' and s.member_id in (md5('sender3')::uuid,md5('sender4')::uuid)) <> 8
     or (select sum(reply_count) from private.chat_room_stat_shards where room_id='probe-counters') <> 4
    then raise exception 'Mixed reads and replies diverged'; end if;
end $$;
SQL
