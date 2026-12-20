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
# Force a long hold. The reminder must still execute after a bounded wait.
sql <<<"begin; select pg_advisory_xact_lock(634123,1902); select pg_sleep(5); rollback" &
holder=$!
for i in {1..30}; do
  if [[ $(sql <<<"select count(*) from pg_locks where locktype='advisory' and classid=634123 and objid=1902 and granted") == 1 ]]; then break; fi
  sleep 0.05
done
command=$(sql <<<"select command from cron.job where jobname='push-event-reminders'")
[[ $command == *private.scheduled_turn* ]]
result=$(sql <<<"begin; set local statement_timeout='4s'; $command; select 'completed'; rollback;" 2>&1)
wait "$holder"
[[ $result == *'3000 ms wait budget'* && $result == *completed* ]]
echo "Reminder completed within four seconds despite five-second hold"
