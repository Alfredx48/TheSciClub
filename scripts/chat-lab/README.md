# Local group delivery experiment

These are local measurements on a disposable Supabase clone, using a production
web build at 8a1d0305. No hosted performance or quota is inferred. The two optional
settings remain off by default.

## What to measure

Use seven chat members and eight other members on Home. The four senders each
submit one message per round. The other six browsers must get each message,
including the other senders. Alternate text with a 256-pixel PNG and caption.
The rounds start 2.6 seconds apart when the previous round has finished in time.
Each reader reloads Home 1.5 seconds after the previous DOMContentLoaded.
Keep the original ordering and report every missing observation.

The latency clock starts in the Send click handler, after attaching and filling.
Report preparation separately. The in-layout time is the next animation frame
with a laid-out text node. The stricter visible time requires at least half of
the marker element in view, followed by an animation frame. This does not test
completion of the image download. Four tall photos can push the first caption
offscreen. If any visibility observation is missing, withhold the visible P95.
Counting only the remaining observations biases the result. Do not pool these
figures with robot timings that begin before button readiness or include the
automation framework's click delays.

The older 156 ms and 1,473 ms results used different builds, traffic, media,
timing boundaries and databases. In a separate instrumented local run, changing
only the start from automation preparation to the browser click changed text P95
from 624 to 218 ms and photo P95 from 1,538 to 830 ms. Both ended at the runner's
DOM observation. That is a measurement difference, not an app improvement.

## Reproduction

Use a throwaway synthetic local stack named scidist. Do not use an existing
development database. Disable outbound jobs and require a validated lab setup
including a CHECK (false) NOT VALID constraint named lab_no_outbound on
net.http_request_queue to prevent new requests. Use a local organization
fixture with 1,196 idle accounts and 15 distinct local robots outside it.
The script adds seven to the largest organization and creates new groups for
regular runs. Use the production build with the local API on 127.0.0.1:54321,
database on 127.0.0.1:54322 and site at http://localhost:5183. The script
needs the local load-test kit with pg installed, its local-only environment and
robot files, and Playwright Chromium. Use only synthetic @local.test accounts.
Do not save keys or robot files in this repository.

For this baseline apply 20261218210000 and 20261218211000 in order, each in one transaction.
Session routing defaults to off. Only on this fixture with 60-minute tokens,
set private.chat_delivery_config.token_window to interval '70 minutes'.
Only seven members of the large chat have fresh sessions in the idle fixture.

Set DELIVERY_LAB=scidist, LT_HARNESS to the kit's harness directory,
LT_SECRETS_FILE and LT_CREDS_FILE to the local robot configuration files,
and LOCAL_ANON_KEY to the local public key. From the repository root run
these individually on an otherwise idle machine.

```sh
node scripts/chat-delivery-local.mjs regular 10 mix
node scripts/chat-delivery-local.mjs org 10 mix
bash scripts/chat-lab/repeat-wal.sh
```

Repeat each workload three times. The runner fails on incomplete delivery,
missing Home feed activity, HTTP or page errors, incorrect send count,
a missing visible text or latest recipient marker, or an unexplained miss.
A photo caption entirely above a bottom-pinned scroller is counted separately.
The full visible P95 stays null on any miss. The upper bound ranks every
missing marker last, so a pass still requires at least 95% of all expected
observations below 500 ms. Text and latest-marker P95 must each be below
500 ms. The observer gets up to one second after layout to finish, retaining
its original timestamps. It blocks service workers and
routes browser requests through Playwright. That disables normal HTTP caching
and imposes local scheduling overhead. Both the database and browsers use the
same host. Do not claim a hosted or mobile-device result.

## Database work

The SQL replay sends four repeat messages in a single statement after priming
unread rows. It captures the cluster WAL insertion position around that
statement, divides by four and rolls back. Concurrent writes and checkpoint
page images can affect this number. It is separate from browser delivery.
The report below uses the paired forward and reverse run on the final script.

| Version | WAL bytes per message, forward | Reverse | Statement ms per message, forward / reverse |
| --- | ---: | ---: | ---: |
| A original | 3,375,720 | 3,436,304 | 131 / 178 |
| B suppress repeated group badge wakes | 2,659,324 | 2,684,030 | 135 / 129 |
| C also filter by session freshness | 1,581,170 | 1,581,472 | 93 / 105 |

With seven recent sessions, C saved about 54% of WAL versus A. An earlier
pair saved about 49%. Both keep durable notifications and unread counters.
In a separate rolled-back all-fresh test the same helper returned 1,203
targets and a single insert still wrote 1,203 message frames. This is not
a rate limit. With the original unrestricted routing the local Realtime
service reported too_many_requests and an unrelated small group then missed
updates. The local tenant was configured for 100 events per second.

On a single insert 73 of 82 ms went to the push/notification trigger. A trial
that updated existing bell rows first and inserted the rest took 98 and
138 ms per message versus 110 and 116 ms with the original upsert in a
forward/reverse comparison. It was discarded. In a diagnostic with the 1,196
idle recipients muted, visible P95 reached 406 ms with 240 observations.
That changes the workload and cannot count toward the target.

## Safety and rollback

The first migration skips a repeated unseen and unread group wake for up to
30 seconds between increments, retaining every tenth wake. A device with a
stale badge after unmuting or a failed recount may take longer to recover.
The second migration narrows only new message and related group bell routing
for groups above 100. It leaves edits, removals and permission controls alone.
An unexpired viewer mark also qualifies. A deleted session without another
fresh session or viewing mark may miss new messages before its JWT expires.
Verify session timestamps and maximum token lifetime for every client before
considering activation. Leave the switch null if those guarantees are unknown.
The guarded function patches fail on unexpected definitions. Test on the
actual target schema before promotion.

Run the SQL tests in supabase/tests from the repo root with psql. The group
notification and large chat tests exercise their own rollback inside a
transaction. Also check perf-b-broadcast-privacy, member-broadcast-privacy,
viewing-a-conversation and busy-conversation-pushes. The last test requires
a local mock push destination and a rollback-only transaction permitting
queue inserts. Never enable real push delivery. To revert, undo 20261218211000
then 20261218210000 in separate transactions. Remove the disposable stack.

The remaining design question is how to avoid rewriting 1,196 durable bell
rows on each send. Any deferred design must preserve recipient eligibility at
send time, ordered counts, the latest actor and excerpt, read/seen races,
mute and block decisions, deletion, and push deduplication across retries.
An offline user must be able to open the bell immediately after a send and
see the right state even when the worker has not run. A session filter alone
cannot provide that or bound fully active groups.

## Browser evidence

A production build with session filtering enabled gave these 10-round results.
The first set measured visible captions only. A follow-up added a separate
layout sensor so that missing observations could be diagnosed. All times in ms.

| Workload | Run 1 | Run 2 | Run 3 |
| --- | ---: | ---: | ---: |
| Seven members, text visible P95 | 371 | 327 | 334 |
| Seven members, photo caption visible P95 | 433 | 269 | 554 |
| Seven members, combined visible P95 | 401 | 294 | 527 |
| 1,203 members, combined layout P95 | 702 | 840 | 738 |
| 1,203 members, visible observations out of 240 | 222 | 236 | 226 |

All 720 large-group markers reached layout. Some late captions were already
above the visible scroll area. One instrumented example had the missed marker
438 pixels above the viewport. No visible percentile is claimed for incomplete
runs. Other large-group trials also missed the threshold, including a text-only
run at 776 ms visible P95. Across conditions the group of seven was quicker,
but neither workload consistently met the target.

A second series using the checked-in runner, including its websocket routing,
recorded seven-member visible P95 of 373, 814 and 1,537 ms, all 720 captions
observed. The large group reached 1,513 ms layout P95 (234/240 visible).
Other local suites ran concurrently and Linux CPU pressure rose above 50%
on the ten-second average. Keep those results as an interference warning.
Use a dedicated host before drawing capacity conclusions.

## Deferred group notification experiment

Apply 20261218212000 after the two routing migrations. It creates a private
queue and a sleeping pg_cron job. The feature is off by default. To reproduce
on the disposable clone, enable the 70-minute window described above and set
private.chat_delivery_config.defer_repeats to true. Run these separately.

```sh
DELIVERY_LAB=scidist bash scripts/chat-lab/repeat-bells.sh
DELIVERY_LAB=scidist bash scripts/chat-lab/bell-read-race.sh
```

The first script alternates the switch and times four repeat writes in a
rolled-back transaction with the same four recent senders. A push cooldown
and existing unread bells are preconditions. The output columns are switch,
jobs enqueued, jobs drained, save WAL bytes per message, total WAL bytes per
message, time for four saves in ms, then drain time in ms. The next line
reports idle bell rows and minimum and maximum counts. It includes the batch
work but excludes the scheduler's own bookkeeping. Actual scheduled execution
is exercised separately by the browser runs. The second script commits a
temporary thread on the lab clone, holds a concurrent read lock, checks a
non-blocking retry, then removes the thread. Use only when no other test is
running, the queue is empty and the synthetic members have no devices.

### Scope and correctness

Only existing unread and unseen group bells in groups above 100 members can
be queued. This requires verified session routing, no recent session or
viewer mark, no push subscription, and no new push claim. First alerts,
newly unseen alerts, recent users, push recipients, smaller groups, direct
messages, the stored message, chat counters and message broadcasts keep
their normal transaction. With many active members or push registrations
the proportion of saves eligible for deferral falls. Time the first alert
and an all-active group separately before considering release.

Each job holds the message ID, enqueue time and original notification IDs.
A worker uses one atomic claim and update, merging up to 16 messages into
one update per affected bell. It cannot create an unread bell, reset seen
or read flags, roll back a newer preview or change a push claim. A deleted
message or a recipient who left, was suspended or blocked the sender before
processing can lose a pending increment. A subsequent mute prevents future
messages and preserves the earlier increment, matching send-time eligibility.
The app bell includes eligible pending changes immediately. The email and
text jobs record the timestamp they used to compose each reminder in the
same SQL statement. Raw table readers and other derived views can see the
prior values until processing. The scheduled interval is five seconds,
not a maximum delay. The worker sleeps again on the first empty tick.

Check the flags and queue age on the isolated stack. No recipient data is
needed for this check.

```sql
select active from cron.job where jobname='drain-group-bells';
select count(*) as queued, now()-min(queued_at) as oldest
from private.group_bell_jobs;
```

If work is more than 30 seconds old the sender uses synchronous processing.
A later send reactivates a sleeping worker with pending work, including
when the oldest job is stale. The worker warns in the database log after
30 seconds. Busy batches retry together for the first 15 seconds. Persistent
conflicts and database errors trigger individual retries. A job that fails
on its own waits a minute before another attempt. No message or member ID
is logged. There is no external alert. Monitor the oldest job and retry_at. Never discard
pending jobs to clear a failure. Turn defer_repeats off, resolve contention,
then run private.drain_group_bells() until the queue is empty. The undo
locks message writes while it finishes draining and refuses to proceed on
lock conflict. Apply 20261218212000's undo in one transaction before undoing
either earlier migration. The rollback-only SQL regression test is
supabase/tests/deferred-group-bells.sql. Run from the repository root.

### Local repeat results

In three paired rollback-only replays (off/on, on/off, off/on), four
sequential inserts in one transaction took a median 347.8 ms with deferral
off and 103.7 ms with it on. The worker took another 175.1 ms at the median.
Foreground WAL per message fell from 1,668,692 to 455,678 bytes. Including
the drain it fell to 789,580 bytes (53% less, excluding separate scheduler
bookkeeping). All 1,196 idle bells advanced from 11 to 15 in all six runs.

The separate browser test used a production build, local Supabase, four
senders among seven active group members, 1,196 idle members without push
subscriptions and eight Home readers. Each run alternated text and photos
across 40 sends. From the Send click to a recipient message marker having
layout, P95 was 678 ms in the pre-switch run and 394, 386 and 383 ms with
deferral enabled. All 720 expected markers appeared, with no HTTP or browser
errors. Only 238, 234 and 235 of 240 per run met the stricter half-visible
marker check. No visible-delivery P95 or photo paint time is claimed.
All queued work drained and every idle bell had the expected count.
Host contention affected earlier trials. These are local observations for
a mostly idle group. They do not establish hosted latency or speedups in
small groups, all-active groups or groups with many push subscriptions.


Before enabling session routing, verify token lifetimes and the session
refresh timestamps. Before enabling deferral, verify that the function
public.my_notifications(timestamptz,integer) reads private.bells_with_repeats.
Recheck after any replacement of the bell reader, including an older wiki
migration that may land later. Drain before replacing it. A reader that
reverts to raw notifications stops new deferrals and the reminder watermark
uses the raw time until the projection is restored.

### Scroll and retry verification

Without the scroll fix the bottom gap reached 433 pixels after the oldest
row left the 32-row window. This affected text as well as photos. With
native scroll anchoring disabled only for that moving window, the same
mixed test recorded the following click-to-visible results on the local
production build. The worker and session routing were enabled.

| Group | Visible P95 in ms, three runs | Visible markers | Page or HTTP errors |
| --- | --- | --- | --- |
| Seven active, 1,196 idle | 348, 395, 340 | 720 of 720 | 0 |
| Seven active only | 241, 237, 239 | 720 of 720 | 0 |

All three large runs ended with an empty queue and identical counts across
all 1,196 idle recipients, increasing by 40 each run. The test used the
same synthetic workload and loopback ports 55321 and 55322 on this host.
The photo metric measures caption visibility. Image download and decode
are outside it. The feature switches remain off on migration.
