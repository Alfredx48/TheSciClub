# Group send memory investigation

Baseline c2879986. This is a local diagnostic. No change to routing, message
handling, permissions or query plans is proposed.

## Reproduction

The archived host samples round available memory to 0.01 GiB and percent
used to 0.01 percentage points. Intersecting the ranges for
available / (1 - used fraction) gives 433.82 to 434.11 MiB. Use 434 MiB as
the aggregate Linux cgroup v2 limit with two CPU equivalents and 1 GiB of
swap allowance. CPU and swap are lab choices. The service placement, page
cache, data volume and time since restart on the hosted machine are unknown.

Use an isolated copy of the local Supabase fixture with outbound HTTP
disabled and the scheduler off. Use synthetic accounts. The fixture has
127 members. Restore the original direct-message block trigger, include
chat_send_once and the profile age visibility migration, set token_window
to 24 hours, and leave defer_repeats off as in the interrupted baseline.
Use two PostgREST connections. The local database is a partial schema
fixture with the relevant chat changes, not a full copy of hosted data.

1. Isolate PostgreSQL. On two authenticated sessions issue four concurrent
   chat_send_once requests in pairs through the two sessions every ten
   seconds for 15 rounds. Time the SQL call separately from commit. The 60
   calls had P95 30.7 ms. The database container peaked near 120 MiB and
   used no swap. This excludes browser work and live delivery.
2. In separate transactions, hold FOR NO KEY UPDATE on the existing
   notification rows for the test thread for 300 ms. Send twice to this
   thread and once to another thread with the same membership. Sample
   pg_blocking_pids before releasing the lock. Repeat holding only the
   chat_threads row. Roll back the sends and remove the fixtures.
3. Share the same limit across PostgreSQL, Realtime, Kong, Auth and
   PostgREST. Open five chat pages and two Home pages with the current
   production build. Leave the other 120 accounts idle. Wait 60 seconds.
   Every ten seconds for 15 rounds, have four chat pages send at once.
   Record click to visible message for each of the four other viewers.
   Check counts and newest messages after each round.
4. Sample each service cgroup every 250 ms. Estimate its footprint as
   memory.stat anon + shmem + memory.swap.current. This includes swapped
   pages and excludes ordinary file cache and kernel memory. It is not
   resident memory or a measurement of individual query allocations.
   Compare the median over the last ten quiet seconds with the median
   during sends. Read database temp_bytes and statement temp blocks.

## Lock results

| Held row set | Same thread, ms | Other thread, ms |
| --- | ---: | ---: |
| Notifications | 319, 339 | 23 |
| Thread | 311, 319 | 9 |

With notifications held, the first send waited on the holder and the second
waited on the first send. With only the thread held, both waited directly
on the holder. Both paths can serialize writes. A transaction ID wait alone
does not identify the contested table. The hosted sample had no row identity.

## Shared limit results

| Service | Quiet MiB | Sending MiB |
| --- | ---: | ---: |
| Realtime | 187.8 | 188.0 |
| PostgreSQL | 124.9 | 138.4 |
| Kong | 95.7 | 96.7 |
| PostgREST | 90.8 | 90.7 |
| Auth | 12.6 | 12.2 |

All 60 saves succeeded. All 240 expected arrivals were observed, with
83 ms P95 click to visible. All 122 non-viewing recipients had the expected
counts and latest message each round. Swap occupancy was already 206 MiB
before sending and reached 228 MiB near the end. Occupancy does not measure
swap traffic. There were no database temporary bytes written in the clean run.

The top authenticated statement was chat_send_once at 60 calls and 1,209 ms
total elapsed time, followed by chat_viewing at 35 calls and 51 ms, and
my_badge_counts at 44 calls and 51 ms. Elapsed time includes waiting.
These numbers describe a chat workload only and cannot rank the whole app.

The local host did not reproduce the delivery slowdown. The service footprint
dominates this local memory budget even before sending. PostgreSQL showed the
largest increase during sends, but the data does not distinguish cached pages,
connection state and query allocations. The hosted run had 21.4 MiB of
database temporary writes with no statement attribution. Its scheduler and
other activity were not replayed. Measure service placement and per-process
memory before attributing the hosted slowdown to individual queries.

## Isolating the cost of connections and group size

The local stack uses Kong. Hosted service placement has not been verified.
The footprint estimate above can double count pages present in both swap
and RAM. Do not add the five estimates to infer hosted RAM requirements.

### Database-only controls

Use the isolated PostgreSQL clone described above, two CPU equivalents,
434 MiB of memory, scheduler disabled and no external delivery. Keep the
same 127 synthetic members in each of four threads. Use an authenticated
transaction for each send and include the time waiting for a client slot
and committing. Rotate synthetic authors to respect the send limit. Alternate
the scenario order each round. Run connection counts 2, 5, 5, 2 with 15
rounds per block and six warm-up sends per connection. Allow 50 ms between
scenarios. This is an accelerated contention test, not a capacity estimate.

| Metric | Two connections | Five connections |
| --- | ---: | ---: |
| Allocated after warm-up, summed across senders | 12.4–13.2 MiB | 31.1 MiB |
| One send P95 (30 samples per pool size) | 14.4 ms | 14.8 ms |
| Four sends to one group P95 (120 samples) | 46.0 ms | 45.6 ms |
| Four sends to four groups P95 (120 samples) | 31.1 ms | 19.6 ms |

Measure allocation by summing total_bytes from pg_backend_memory_contexts
inside each client session between transactions. This measures retained
allocator space, including unused space. It excludes shared buffers and
cannot tell how high a query peaked. Two freshly connected sessions together
allocated 2.8 MiB. After running badge, Home, chat open and send operations,
the two together allocated 14.5 MiB. Five similarly exercised sessions held
42.7 MiB and ten held 84.7 MiB. Closing eight left 17.5 MiB on the remaining
two. These are separate measurements from the send-only warm-up.

### Where a message spends time

Use EXPLAIN (ANALYZE, BUFFERS, WAL, FORMAT JSON) on a chat_messages insert
inside a rolled-back transaction. Rotate four authenticated senders, keep
five members viewing and exclude the first insert. Each row below gives
the median of 20 inserts. This excludes commit and network costs.

| Group size | Insert | Notification trigger |
| ---: | ---: | ---: |
| 7 | 1.69 ms | 0.80 ms |
| 32 | 3.71 ms | 2.59 ms |
| 127 | 10.21 ms | 8.14 ms |

A separate 21-insert trace with nested statement tracking attributed 177 ms
of 183 ms inside notifications_record to the notification upsert. The
upsert wrote about 2.45 MB of WAL and no temporary blocks. Nested statement
times overlap. Do not sum them.

On five fresh sessions per operation, measuring the median allocation
increase after the first call and again after three calls, send retained
4.67 MiB in a seven-member group and 4.73 MiB in a 127-member group.
The third call showed no material growth. Home first cards retained 1.49
MiB, opening chat 0.92 MiB and a 25-row directory read 0.72 MiB. Badge
counts varied from 1.18 to 3.55 MiB across fixtures. There were no events
and no blocks in this dataset. It cannot establish a production ranking,
real search costs or permission parity. Direct authenticated calls to the
restricted block helper were refused. No access changes were made.

### Temporary files and monitoring

With 4,816 tracked statements and 4 MiB work_mem, reading the numeric
statement statistics with pg_stat_statements(false) wrote no temp bytes.
Requesting the text too, even for count(*), wrote 4,953,656 bytes. The
existing snapshot already reads numbers first and conditionally requests
text for missing labels. This experiment does not identify the writer
on the hosted project. In the archived comparison, 8,668,698 of 22,441,110
temporary bytes appeared before the first send.

For a future comparison, mark the sampler and harness connections with
application_name. LIKE '%group_bells%' also matches the hyphenated cron
job name in monitoring SQL. The archived worker label cannot establish a
worker run. Use a dedicated application name or exact function identity.
Record counter changes with elapsed time between fresh readings, file
refaults and CPU steal, and numeric statement deltas without SQL text.
Keep the same safety limits. Compare idle and active windows. Do not
broaden permissions or change the connection pool on this evidence.

## Finding the writer without reading logs

Use the numeric statement sample on PostgreSQL with pg_stat_statements
1.11. Run from the repository root against the selected lab database.
This is a manual diagnostic. It installs nothing and makes no app calls.
Keep the files outside the repository. Use the same instance and role
for both samples. Never grant broader rights just to run this check.

```sh
umask 077
mkdir -p "$HOME/statement-samples"
psql -Xq -f scripts/chat-lab/statement-sample.sql > "$HOME/statement-samples/before.csv"
# Run the measured workload once.
psql -Xq -f scripts/chat-lab/statement-sample.sql > "$HOME/statement-samples/after.csv"
python3 scripts/chat-lab/statement-cost.py "$HOME/statement-samples/"{before,after}.csv
```

The report sorts by temporary bytes written, then cumulative execution
time. It does not request statement text. Elapsed time includes waits.
Compare top-level entries separately from nested entries to avoid double
counting. A query ID is local evidence, not a durable name. Check for
counter resets and evictions. A statement that appeared and disappeared
between samples is invisible. Compare with the database temp_bytes delta,
allowing for statistics flush lag, role visibility, block rounding and
other database work. Sampling itself consumes resources. Keep samples
outside timed sections and include an idle control.

The first CSV record contains the clock, server start, database temp
bytes, deallocation count, statistics reset time and tracking mode.
The two queries are close in time but not atomic. Exit code 2 means the
ranking is incomplete due to changed or missing counters or evictions.
Treat that result as inconclusive. Check the target explicitly before each
sample. Server start time alone cannot identify a project. Canceled and
unfinished statements may not appear in statement counters. With top-level
tracking, nested operations are included in their caller's cost.

## Recipient routing experiment

A disposable trigger variant joined the previous row and checked member,
topic and burst visibility before computing session targets. It left
per-member selection until after routing. In two pairs per setting with
127 members and five viewing, each block measured 20 repeat inserts
after one initial insert. Median insert time increased from 13.33 to
13.99 ms with routing off and from 11.45 to 12.50 ms with a 24-hour
window. The existing trigger stays unchanged. Never reuse a recipient
list across messages because visibility and active sessions can change.

## Local worker comparison

Install the pending worker on a disposable database with the real cron
scheduler. Disable unrelated jobs and outbound delivery. Keep session
routing at 24 hours in both modes. Only change defer_repeats, in order
off, on, on, off. Each block uses a new thread with 127 synthetic members,
five viewing, two other recent sessions and 120 idle without push devices.
Two authenticated sessions each send twice per burst, every ten seconds
for seven bursts. Verify the current broadcast partition exists first.

| Measurement | Synchronous | Worker enabled |
| --- | ---: | ---: |
| Messages committed | 56 | 56 |
| Burst start to each commit P95 | 52.9 ms | 44.7 ms |
| Same P95 excluding first burst of each block | 48.7 ms | 42.1 ms |
| Messages deferred | 0 | 54 |
| Distinct database broadcast records | 392 | 392 |
| Cluster WAL bytes including scheduler activity | 10,035,744 | 4,370,536 |
| Database temporary bytes observed | 0 | 0 |

Every burst had the expected counts and latest message for 122 recipients,
no viewer bells and 28 distinct broadcast records. All 28 scheduled runs
succeeded. The last observed drain completed within 3.83 seconds of its
burst starting, including polling delay. The queue ended empty and both
timers stopped. Commit timing includes waiting for the previous send on
the same session. Broadcast records show intent, not receipt on a device.
These two short blocks per mode favor batching because most members are
idle. Cluster WAL includes other writes and varies with checkpoints.
This comparison cannot establish a memory or CPU reduction, sustained
capacity, behavior under backlog or hosted delivery latency.

## Checking statement attribution

Adjacent numeric samples on the clone showed zero database temporary
bytes. A separate window with two admin query snapshots in a rolled-back
transaction produced 5,037,258 database temporary bytes. One statement
with two calls accounted for 5,038,080 bytes in whole temporary blocks.
This demonstrates how the snapshot can spill locally. It cannot attribute
past hosted writes. Neither test required reading hosted logs.

## Directory and snapshot follow-up

In an isolated PostgreSQL 18 fixture with 1,500 synthetic members, 500
block relationships, mixed visibility and an empty organization graph,
compare the view from 20261222190000 with statement-local viewer lookups.
Use a stable SQL uid function reading the transaction JWT, alternating
the two views, six warm-ups and 30 timed EXPLAIN ANALYZE runs per shape.
These are execution times excluding planning and transport.

| Directory read | Previous P95 ms | Revised P95 ms |
| --- | ---: | ---: |
| First 1,000 cards | 12.911 | 7.382 |
| First 1,000 picker rows | 3.526 | 1.291 |
| One full profile | 0.113 | 0.132 |

The extra fixed work for one profile was under 0.02 ms. The actual change
is six scalar subqueries, with no new index, writes or network calls.
Ordered full rows matched for six identities on one prepared plan.
The rollback restored the original view definition. This fixture uses
stand-ins for injury classification and authentication. Repeat the
directory-viewer, age and block tests on a full stack before deployment.

For the admin snapshot, 4,550 synthetic query shapes with long labels
and 100 repeated calls produced 810 temporary blocks per snapshot at
4 MiB work_mem. At 8 MiB this fell to zero for the same top 50 count.
Do not increase the memory budget under pressure. The extension
materializes all statement text when a missing label requires it.
The existing fast path already avoids that call when labels are known.

Chat notification upserts remain the dominant measured cost. Do not
duplicate the deferred worker or skip row locks protecting exact counts.
Home's first read already materializes visibility once and ranks at most
300 candidates. The Events read already combines visible events and
redacted invitations, sorts by start and ID and uses an existing start
index. No measurements here justify changing either permission path.
The chat fixture has only two Home reads and no representative Events
traffic. There is no whole-app ranking or demonstrated CPU reduction.
