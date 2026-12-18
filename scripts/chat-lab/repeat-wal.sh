#!/usr/bin/env bash
set -eo pipefail
# Local disposable clone only, with both migrations applied. A restores
# baseline, B keeps burst suppression, C also enables session routing.
cd "$(dirname "$0")/../.."
[[ ${DELIVERY_LAB:-} == scidist ]] || exit 1
for mode in A B C C B A;do
{
echo 'begin;'
echo "set local lock_timeout='3s';"
echo "select 1/count(*) as guard from pg_constraint where conrelid='net.http_request_queue'::regclass and conname='lab_no_outbound' and pg_get_constraintdef(oid) like 'CHECK (false)%' \gset"
echo "update private.chat_delivery_config set token_window='70 minutes';"
if [[ $mode != C ]];then cat supabase/undo/20261218211000.sql;fi
if [[ $mode == A ]];then cat supabase/undo/20261218210000.sql;fi
cat <<'SQL'
select thread_id as chat from public.chat_thread_members join public.chat_threads t on t.id=thread_id where organization_id is not null group by thread_id order by count(*) desc limit 1 \gset
select member_id as sender from public.chat_thread_members where thread_id=:'chat' order by member_id limit 1 \gset
update public.notifications set count=11,created_at=now() where thread_id=:'chat' and read_at is null;
insert into public.chat_messages(thread_id,author_id,body) values(:'chat',:'sender','warmup');
select pg_current_wal_insert_lsn() as start, clock_timestamp() as started \gset
insert into public.chat_messages(thread_id,author_id,body) select :'chat'::uuid,member_id,'repeat' from public.chat_thread_members where thread_id=:'chat' order by member_id offset 1 limit 4;
select round(pg_wal_lsn_diff(pg_current_wal_insert_lsn(),:'start')/4),round(1000*extract(epoch from clock_timestamp()-:'started'::timestamptz)/4,1);
rollback;
SQL
} |docker exec -i supabase_db_scidist psql -XqAt -U postgres -v ON_ERROR_STOP=1 |sed "s/^/$mode /"
done
