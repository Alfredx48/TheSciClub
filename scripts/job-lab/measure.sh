#!/bin/bash
# Dedicated offline scratch clone, prepared as in README. Run from repo root.
set -euo pipefail
box=scijobs-c
[[ $(docker inspect "$box" --format '{{.HostConfig.NetworkMode}}') == none ]]
sql() { docker exec -i "$box" psql -XqAt -U postgres -v ON_ERROR_STOP=1 -d mixa; }
[[ $(sql <<<"select current_setting('cron.launch_active_jobs') = 'off' and current_setting('listen_addresses') = '' and to_regclass('lab.mem') is not null") == t ]]
before() { cat supabase/undo/202612190{2,1}0000.sql | sql; }
trap before EXIT
echo run,version,job,runs_day,ms
run=0
for version in before after after before before after; do
  ((++run))
  if [[ $version == before ]]; then before; else cat supabase/migrations/202612190[12]* | sql; fi
  for job in notification-emails push-event-reminders watch-the-app event-notices-auto snapshot-query-stats link-preview-retry event-change-emails push-important-reminders waiting-emails record-wheelie-winners lift-strike-pauses tidy-request-logs keep-app-speed-days refresh-wheelies; do
    count=8
    case $job in
      snapshot-query-stats) weight=96 ;;
      push-important-reminders) weight=96; if [[ $version == after ]]; then weight=56; fi ;;
      waiting-emails) weight=24; if [[ $version == after ]]; then weight=13; fi ;;
      record-*|lift-*|tidy-*|keep-*) weight=24; count=3 ;;
      refresh-*) weight=1; count=1 ;;
      *) weight=288 ;;
    esac
    command=$(sql <<<"select command from cron.job where jobname='$job'")
    [[ -n $command ]]
    echo "begin; set local lab.clock='2026-12-18 12:15Z'; $command; rollback;" | docker exec -i "$box" sh -c 'cat >/tmp/op.sql'
    result=$(docker exec "$box" pgbench -U postgres -n -C -c 1 -t "$count" -f /tmp/op.sql mixa 2>&1) || { echo "$result" >&2; exit 1; }
    grep -q 'number of failed transactions: 0 ' <<<"$result"
    if grep -Eq 'aborted|ERROR|WARNING' <<<"$result"; then echo "$result" >&2; exit 1; fi
    ms=$(awk '/latency average/{print $4}' <<<"$result")
    echo "$run,$version,$job,$weight,${ms:?}"
  done
done
