"""Ten one-minute pairs. Replay the starts at 16:00 through 16:09 UTC on a weekday."""
import concurrent.futures
import math
import statistics
import subprocess
import time
from pathlib import Path

box = "scijobs-b"
docker = ["docker", "exec", "-i", box]
def run(*args, data=None):
    return subprocess.check_output(args, input=data, text=True).strip()

def sql(statement):
    return run(*docker, "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "mixa", data=statement)

if run("docker", "inspect", box, "--format", "{{.HostConfig.NetworkMode}}") != "none" or sql("""
select current_setting('cron.launch_active_jobs')='off' and current_setting('listen_addresses')=''
and to_regclass('lab.mem') is not null
and (select count(*) from cron.job where command like '%pg_advisory_xact_lock(634123, 1902)%')=15
""") != 't':
    raise SystemExit('Expected the isolated candidate lab')

jobs = dict(row.split('|',1) for row in sql("""
select jobname,command from cron.job where active and command like 'select %'
""").splitlines())
schedule = [
    ['push-event-reminders','push-important-reminders','push-daily'],
    ['link-preview-retry'],
    ['event-change-emails','notification-emails'],
    ['event-notices-auto'],
    ['watch-the-app'],
    ['push-event-reminders','grant-open-notify'],
    ['link-preview-retry'],
    ['notification-emails','event-change-emails','lift-strike-pauses','record-wheelie-winners'],
    ['event-notices-auto'],
    ['watch-the-app']
]
prefix = '/tmp/windows_' + str(time.time_ns())
run(*docker, 'sh','-c','cat >'+prefix+'.sql',data=Path(__file__).with_name("read.sql").read_text())
start = time.time()+10
p = subprocess.Popen([*docker, 'pgbench','-U','postgres','-n','-M','extended','-c2','-j1','-R10','-T1212','-l','--log-prefix='+prefix,'-f',prefix+'.sql','mixa'],stdout=subprocess.PIPE,text=True)
busy = set()
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as workers:
    for i, names in enumerate(schedule):
        window = i*2 + (1 if i%2==0 else 0)
        busy.add(window)
        time.sleep(max(0,start+60*window+3-time.time()))
        tasks = [workers.submit(sql, 'begin; '+jobs[name]+'; rollback;') for name in names]
        for task in tasks:
            task.result()
        print(i, names, 'done at', round(time.time()-start-60*window,3),flush=True)
out = p.communicate()[0]
if p.returncode or 'number of failed transactions: 0 ' not in out:
    raise RuntimeError(out)
near = [[] for _ in range(20)]
rows = [[] for _ in range(20)]
for line in run(*docker,'sh','-c','cat '+prefix+'.[0-9]*').splitlines():
    fields = line.split()
    lag = int(fields[2])/1000
    window = int((int(fields[4])+int(fields[5])/1e6-lag/1000-start)//60)
    if 0 <= window < 20:
        rows[window].append(lag)
        phase = int(fields[4])+int(fields[5])/1e6-lag/1000-start-60*window
        if 3 <= phase < 4:
            near[window].append(lag)
def p95(r):
    return sorted(r)[math.ceil(len(r)*.95)-1]
for label, group in [('quiet',set(range(20))-busy), ('scheduled',busy)]:
    sample = [x for i in group for x in rows[i]]
    print(label,len(sample),p95(sample),statistics.median(p95(rows[i]) for i in group),max(p95(rows[i]) for i in group))
    aligned = [x for i in group for x in near[i]]
    print(label, "first second", len(aligned), p95(aligned))
