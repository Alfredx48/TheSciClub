"""Local synthetic clones only. Copy evidence to a private, persistent directory."""
import csv, hashlib, json, os, subprocess as sp, sys, time
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=False)
root = Path(__file__).resolve().parents[2]
lab = Path(__file__).parent
pacific = ZoneInfo('America/Los_Angeles')
def run(*args, data=None):
    p = sp.run(args, input=data, text=True, capture_output=True)
    if p.returncode or 'WARNING:' in p.stderr or 'aborted' in p.stderr:
        raise RuntimeError(p.stderr[:800])
    return p.stdout.strip()

def sql(box, cmd):
    return run('docker','exec','-i',box,'psql','-XqAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','mixa',data=cmd)

def table(name, header):
    stream=(out/(name+'.csv')).open('w', buffering=1)
    w=csv.writer(stream)
    w.writerow(header.split())
    return w

schedules=table('schedule','build job schedule command active')
bodies=table('bodies','build job clock_la start_epoch end_epoch did_work error wait_ms http')
reads=table('reads','build end_epoch latency_ms ok')
windows=table('windows','build pair kind start_epoch end_epoch')
sends=table('sends','build job clock_la recipient_hash kind')
files={str(p):hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted((root/'supabase/migrations').glob('202612190[12]*'))}
clocks=['2026-12-19 17:00Z','2026-07-13 16:00Z','2026-12-19 08:05Z','2026-12-19 22:00Z']
def script_hashes():
    return {name: hashlib.sha256((lab/name).read_bytes()).hexdigest()
            for name in ('accept.py', 'read.sql', 'calendar.sql')}

scripts = script_hashes()
manifest = ''.join(f'{digest}  {name}\n' for name, digest in scripts.items())
(out/'accept.sha256').write_text(manifest)
meta=dict(script_sha256=hashlib.sha256(manifest.encode()).hexdigest(),script_files=scripts,run_id=out.name,after_sha=hashlib.sha256(str(files).encode()).hexdigest(),before_sha='8a1d0305',migration_sha256=files,network='none',cron_launch_active_jobs=False,clock_points=clocks,host='shared desktop, pinned 4 and 6, 2 CPU 512MiB synthetic per container')
(out/'meta.json').write_text(json.dumps(meta))
for build in sys.argv[2:]:
    box='scijobs-'+dict(before='a',after='b')[build]
    assert run('docker','inspect',box,'--format','{{.HostConfig.NetworkMode}}')=='none'
    assert sql(box,"select current_setting('cron.launch_active_jobs')='off' and current_setting('listen_addresses')='' and to_regclass('lab.mem') is not null")=='t'
    if build == 'after':
        calendar = sql(box, (lab/'calendar.sql').read_text())
        (out/'calendar.txt').write_text(calendar + '\n')
        if sorted(calendar.splitlines()) != ['push-important-reminders|37960|0', 'waiting-emails|8760|0']:
            raise RuntimeError('Missing or mismatched seasonal delivery slots')
    jobs={}
    for r in sql(box,"select jobname,schedule,encode(convert_to(command,'UTF8'),'hex'),active from cron.job order by jobname").splitlines():
        j,s,h,a=r.split('|')
        c=bytes.fromhex(h).decode()
        schedules.writerow([build,j,s,c,a])
        if a=='t': jobs[j]=c
    assert ('scheduled_turn' in jobs['notification-emails'])==(build=='after')
    def execute(name,stamp,barrier=None):
        command=jobs[name]
        guard='select private.scheduled_turn();' if 'scheduled_turn' in command else ''
        # Take the same transaction lock before beginning the body timer. The command
        # takes it again reentrantly. Any guard timeout invalidates this run.
        sync=f"select pg_sleep(greatest(0,{barrier}-extract(epoch from clock_timestamp())));" if barrier else ''
        ans=sql(box,f"""begin; set local lab.clock='2026-12-18 12:15Z';
set local lab.job_clock='{stamp}'; set local statement_timeout='30s';
{sync}
select extract(epoch from clock_timestamp()) as q \\gset
{guard}
select extract(epoch from clock_timestamp()) as s \\gset
{command};
select extract(epoch from clock_timestamp()) as finish \\gset
select :s,:finish,(:s-:q)*1000,exists(select from pg_stat_xact_user_tables where n_tup_ins+n_tup_upd+n_tup_del>0),coalesce(current_setting('lab.http',true),'-');
rollback;""")
        s,e,w,dml,http=ans.splitlines()[-1].split('|')
        local=datetime.fromisoformat(stamp.replace('Z','+00:00')).astimezone(pacific)
        bodies.writerow([build,name,local.isoformat(),s,e,'t' if http!='-' else dml,'',w,http])
    # Measure every active job in a fresh session. Both clock offsets for the
    # local-hour send gates. Reports and retention use the synthetic fixture dates.
    for stamp in clocks:
        for name in jobs:
            execute(name,stamp)
    for h in range(24):
        stamp=f'2026-12-19 {h:02}:00Z'
        for row in sql(box,f"""select md5(member_id::text||id::text),which from
          private.notification_emails_due('{stamp}') d cross join lateral unnest(d.ids) x(id)""").splitlines():
            digest,kind=row.split('|')
            sends.writerow([build,'notification-emails',datetime.fromisoformat(stamp.replace('Z','+00:00')).astimezone(pacific).isoformat(),digest,kind])
    print(build,'timings collected',flush=True)
    if os.getenv('PROBE'): continue
    prefix='/tmp/reads_'+str(time.time_ns())
    run('docker','exec','-i',box,'sh','-c','cat >'+prefix+'.sql',data=(lab/'read.sql').read_text())
    start=time.time()+15
    proc=sp.Popen(['docker','exec',box,'pgbench','-U','postgres','-n','-M','extended','-c2','-R10','--random-seed=42','-T1100','-l','--log-prefix='+prefix,'-f',prefix+'.sql','mixa'],stdout=sp.PIPE,text=True)
    # Matched adjacent minutes at the real collision slots.
    slots=['08:05','16:10','16:07','16:47','16:01','16:20']
    with ThreadPoolExecutor(max_workers=6) as pool:
        for index,slot in enumerate(slots + ['16:05','16:11','16:00']):
            i,minute = divmod(index,3)
            busy=i%2
            for k in range(2 if minute==0 else 0):
                t=start+360*i+180*k
                windows.writerow([build,i,'scheduled' if k==busy else 'quiet',t,t+180])
            t=start+360*i+180*busy+60*minute+4
            time.sleep(max(0,t-time.time()-1))
            names=[['refresh-wheelies','push-event-reminders'],['profile-reminders','push-event-reminders','sign-in-secret-reminder'],['record-wheelie-winners','lift-strike-pauses','event-change-emails'],['keep-app-speed-days','event-change-emails'],['notification-emails','link-preview-retry'],['admin-digest','waiting-emails','push-event-reminders'],
                   ['grant-open-notify','push-event-reminders'],
                   ['link-preview-retry','notification-emails']+(['snapshot-query-stats'] if build=='after' else []),
                   ['push-daily','push-important-reminders','push-event-reminders']][index]
            fs=[pool.submit(execute,j,'2026-12-19 '+slot+'Z',t) for j in names]
            for f in fs: f.result()
    report=proc.communicate()[0]
    assert not proc.returncode and 'number of failed transactions: 0 ' in report
    for line in run('docker','exec',box,'sh','-c','cat '+prefix+'.[0-9]*').splitlines():
        x=line.split()
        reads.writerow([build,int(x[4])+int(x[5])/1e6,int(x[2])/1000,'t'])
    print(build,'reads collected',flush=True)

if scripts != script_hashes():
    raise RuntimeError('Test files changed during the comparison')
