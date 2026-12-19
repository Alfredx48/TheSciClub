#!/bin/bash
# Exercise the actual cron commands while another transaction holds the guard.
set -euo pipefail
box=scijobs-c
[[ $(docker inspect "$box" --format '{{.HostConfig.NetworkMode}}') == none ]]
sql() { docker exec -i "$box" psql -XqAt -U postgres -v ON_ERROR_STOP=1 -d mixa; }
[[ $(sql <<<"select current_setting('cron.launch_active_jobs') = 'off' and current_setting('listen_addresses') = '' and to_regclass('lab.mem') is not null") == t ]]
undo() { cat supabase/undo/202612190{2,1}0000.sql | sql; }
trap undo EXIT
cat supabase/migrations/202612190[12]* | sql
# A FIFO keeps the blocker alive only until the parent closes the descriptor.
coproc BLOCKER { sql; }
echo 'begin; select pg_advisory_xact_lock(634123,1902); select 1;' >&"${BLOCKER[1]}"
read -r _ <&"${BLOCKER[0]}"
read -r ready <&"${BLOCKER[0]}"
[[ $ready == 1 ]]
pids=()
for job in notification-emails link-preview-retry event-notices-auto snapshot-query-stats push-important-reminders push-event-reminders; do
  command=$(sql <<<"select command from cron.job where jobname='$job'")
  [[ -n $command ]]
  sql <<<"begin; set local statement_timeout = '10s'; $command; rollback;" &
  pids+=("$!")
done
for i in {1..20}; do
  blocked=$(sql <<<"select count(*) from pg_locks where locktype='advisory' and classid=634123 and objid=1902 and not granted")
  if [[ $blocked == 6 ]]; then break; fi
  sleep 0.1
done
echo 'rollback; \q' >&"${BLOCKER[1]}"
for pid in "${pids[@]}"; do wait "$pid"; done
echo "$blocked of 6 waited on the guard and all completed"
[[ $blocked == 6 ]]
