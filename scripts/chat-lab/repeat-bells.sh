#!/usr/bin/env bash
# Four simultaneous messages in the browser test, simulated as four SQL
# statements in one rollback-only transaction here. Include the worker cost.
set -euo pipefail
[[ ${DELIVERY_LAB:-} == scidist ]] || exit 1
for mode in off on on off off on; do
docker exec -i supabase_db_scidist psql -XqAt -U postgres -v ON_ERROR_STOP=1 -v mode="$mode" -f - <<'SQL'
begin;
select 1/count(*) as guard from pg_constraint where conrelid='net.http_request_queue'::regclass and conname='lab_no_outbound' and pg_get_constraintdef(oid) like 'CHECK (false)%' \gset
select thread_id as chat from public.chat_thread_members join public.chat_threads t on t.id=thread_id where organization_id is not null group by thread_id order by count(*) desc limit 1 \gset
select 1/(count(*)=0)::int as guard from private.group_bell_jobs \gset
update private.chat_delivery_config set token_window='70 min', defer_repeats=:'mode';
update public.notifications set pushed_at=clock_timestamp(),count=11,created_at=clock_timestamp()
 where thread_id=:'chat' and read_at is null and kind='group';
create temp table senders as select member_id from public.chat_thread_members
 where thread_id=:'chat' and member_id=any(private.chat_delivery_targets(:'chat')) order by member_id limit 4;
select 1/(count(*)=4)::int as guard from senders \gset
select pg_current_wal_insert_lsn() as a,clock_timestamp() as start \gset
select format('insert into public.chat_messages(thread_id,author_id,body) values(%L,%L,%L)',:'chat',member_id,'lab') from senders order by member_id \gexec
select pg_current_wal_insert_lsn() as b,clock_timestamp() as saved \gset
select count(*) as jobs from private.group_bell_jobs \gset
select private.drain_group_bells() as drained \gset
select :'mode',:jobs,:drained,
 round(pg_wal_lsn_diff(:'b',:'a')/4),round(pg_wal_lsn_diff(pg_current_wal_insert_lsn(),:'a')/4),
 round(1000*extract(epoch from :'saved'::timestamptz-:'start'::timestamptz),1),
 round(1000*extract(epoch from clock_timestamp()-:'saved'::timestamptz),1);
select count(*),min(count),max(count) from public.notifications where thread_id=:'chat' and kind='group' and read_at is null and member_id<>all(private.chat_delivery_targets(:'chat'));
rollback;
SQL
done
