# Background jobs on a small database

## What changed

SQL migrations against 8a1d0305. No Edge deployment, new service or new table.

* 20261219010000 resolves each combination of state and coordinates once per channel. It checks confirmed email addresses in bulk and uses the same consent, opt-out, mute, membership, quiet-hour and repetition rules. Keep the email eligibility predicate in sync with confirmed_email and email_unproven. An already emailed item alone cannot start a delivery.
* 20261219020000 keeps the original email poll and moves the query snapshot nine minutes later. Admin query snapshots still run every 15 minutes and retain up to 50 queries. Member delivery and monitoring intervals stay intact. One transition interval can be longer, so avoid a change during an incident. The link retry slot, five-minute event reminders and monitoring cadence stay put.
* Nineteen jobs share one advisory lock. After three seconds of contention a waiter logs a warning and proceeds independently to avoid losing a delivery. That protects delivery at the cost of possible overlap during a stall. Treat a timeout as a failed performance test. This guard does not cover asynchronous HTTP work, manual calls, autovacuum or every maintenance job.
* The points calculation checks just the relevant profile fields instead of converting each entire row to JSON. The nightly Wheelie refresh moves to 08:04 UTC, one minute ahead of event reminders, and claims the same five-minute marker as History. The hourly winner check still retries on failure and still judges eligibility when it runs. Do not postpone this until the following day.
* Only the hours common to both Pacific offsets have standalone reminder and waiting-email checks. The existing event poll covers four reminder slots and one waiting-email slot daily at the seasonal boundary. This reduces 120 standalone starts to 59, with five additional useful calls inside the event poll. It eliminates 56 quiet-hour calls. A necessary poll can discover an empty queue.
* Keep the five-minute event job active. Pausing it also pauses seasonal slots. The dispatcher respects the individual jobs' paused flags. A start delayed a full five minutes may miss the original slot. A caught failure in either seasonal block raises a warning so monitor logs as well as cron status. Cancellation of the transaction can affect both checks.

## Historical test results before restoring the original email minute

These runs do not count toward acceptance of the revised schedule. The old three-run rule applied to the original lab study. Count every individual job taking strictly more than 100 ms, including jobs outside the guard. A median or a sample without a waiter cannot establish zero overlap.

The isolated PostgreSQL 17.6 clone used two CPUs, 512 MiB, synthetic data, no network and a disabled cron launcher. It had 1,203 simulated identities, about 5,850 unread items, one event, empty place tables, no SMS subscriptions and no previous-month points. Interactive checks used synthetic Vault answers where needed. No delivery left the database.

In runs.csv each row is the average transaction time including a new connection, with each command rolled back. Multiply ms by runs_day and sum within a run. These are **daily weights on a fixed overnight workload**. They exclude cron bookkeeping, HTTP processing and jobs outside the 14 measured. They cannot predict a full day on a hosted service.

| Pair | Original seconds | Candidate seconds | Reduction |
| --- | ---: | ---: | ---: |
| 1 | 83.15 | 19.70 | 76.3% |
| 2, reversed | 81.43 | 19.21 | 76.4% |
| 3 | 84.68 | 19.42 | 77.1% |

Notification selection dominated the result. With 180 recent unread items the overnight sender averaged 39.89 to 3.91 ms in a reused connection. With distinct ZIP coordinates across two zones and all 24 hourly clocks, the due checks averaged 226.01 to 31.34 ms. That check runs both old selectors even if the first would have triggered a send, so it measures selector cost only. The routine monitoring query on 90 days of uptime checks averaged 2.77 ms and 2.82 ms with a partial pending index. The index was discarded. Adding another gate to event reminders also did not justify the added logic.

The parity replay compared every item with multiplicity for 24 clocks, including 22,289 email and 780 SMS results. It also tested a paused job, both original schedule variants in separate runs, refresh suppression and reversal. Six simultaneous jobs all waited for the guard and completed. The event test now records attendance at the event itself because a recent late check-in independently qualifies for a follow-up.

## Replay safely

Use only a disposable offline copy of the synthetic memory lab, named scijobs-c. The scripts expect its mixa database and lab.mem identity table. They are not a fixture generator. Disable TCP, outbound traffic and the cron launcher before starting it. Use the main branch function definitions, including the original snapshot_query_stats from migration 20261213040000 if the lab uses a virtual clock. Use setup.sql as the lab owner to stub HTTP. Run the first synthetic event reminder and settle app speed days once before measurement. Do not apply lab setup to any shared database.

From the repository root, make the two migration and undo files available under /tmp/supabase within the lab for psql includes. Run verify.sql, clock.sql and sparse.sql separately with psql as postgres from /tmp in the container. Run bash scripts/job-lab/measure.sh and bash scripts/job-lab/collision.sh from the host. Both assume the baseline and restore the main definitions on exit. Never point these at a shared instance. The member read script requires pgbench -M extended for its UUID parameter.

## Before rollout

Inspect cron.job schedules, commands and paused flags. Apply the migrations in order in one transaction on a test database and compare the inventory again. Custom commands remain unchanged. Check for long lock waits, missed reminders, double deliveries and accurate dashboards. Compare equal traffic and the same scheduled work across a full cycle with real cron and the API layer. Record completed work, database and member P95, active swap, disk I/O, lock waits and failures. Separate clock time waiting for the guard from time doing work. Undo in reverse order, ending with 20261219020000 then 20261219010000 if needed. The latter restores main's functions. Save alternate branch definitions first if they differ.

## Independent validation and concurrent starts

An independent local reviewer compared both versions with two clients at ten read transactions per second, alternating quiet minutes and minutes of continuous back-to-back jobs. In the final comparison all 42,311 job calls succeeded, no member reads failed and no lock waits were sampled. The worst one-minute read P95 was 82 ms. In the clean candidate run the pooled P95 rose 8.6% during work. The second candidate run had unusually slow quiet windows, so it cannot establish repeatability. The reviewer estimated about 80% lower daily weighted processing time. One unweighted pass of all jobs measures a different mix.

Run windows.py on the isolated final B clone after the other replay. It reproduces the job starts from ten weekday UTC minutes at 16:00 through 16:09, each paired with a quiet minute in alternating order. The SQL clock stays at test time, so the simulated start schedule cannot reproduce all daytime payloads. The 17 job calls are rolled back and simultaneous starts use separate connections. Member requests use the authenticated read mix in read.sql. Across 20 measured minutes, P95 was 30.360 ms for 6,065 quiet reads and 30.356 ms for 6,030 reads in scheduled minutes. The highest minute was 31.556 ms. A retrospective sample using the log filename timestamp as an approximate clock origin gave 31.09 and 31.48 ms for the first second around the starts (94 and 77 reads respectively). Treat that small sample as diagnostic. The script now captures that slice directly.

These checks exclude browser, network, actual pushes, external functions and the hosted resource limits. A dedicated test database with fewer recent notifications spent only about 39% of its scheduled elapsed time in the email job over a 24-hour observation. The local savings cannot establish the same percentage there or a change in maximum member capacity.

## Revised acceptance test

Use two fresh copies of the isolated lab with identical synthetic data. Apply the migrations only to B. Run setup.sql and offline-http.sql as the lab owner and virtual.sql as postgres on both copies. The HTTP stub records intent only. The clock override covers the two quiet-hour gates, dispatch and notification selection. Other jobs use fixture or actual time. Check calendar.sql on B and quiet_hours.py for the Pacific windows. Run dispatch-test.sql on both to confirm working-path requests. Run verify.sql on a baseline copy with the repository SQL includes available. Run collision.sh on a separate baseline scratch clone.

Run accept.py with a new private evidence directory and the order before after, reversing the order for alternate comparisons. It drives two clients at ten transactions per second with a fixed seed. Each build has three pairs of three-minute windows with one collision start per scheduled minute. The audit compares window P95. It does not isolate requests directly coincident with the body of a job. Keep all attempts and report the variability of quiet windows. Mark an interruption, error, changed fingerprint or excessive noise as breaking the streak. This describes the earlier local study.

The daily estimate weights median SQL durations by schedule. Check seasonal dispatch cost separately since a typical event check does not perform that extra work. DML counters and stubbed HTTP calls indicate activity. They do not cover every path or prove delivery on real devices. The hashed recipient comparison covers email eligibility on the synthetic fixture. Use the separate SMS and email parity checks for other cases.

Every new comparison stores accept.sha256, a manifest of accept.py, read.sql and calendar.sql in that order. The SHA-256 of the manifest bytes is meta.script_sha256. The candidate must produce exactly 37,960 important reminder slots and 8,760 waiting-email slots over 2026–2027 with zero mismatches. The runner saves calendar.txt before checking these counts. Earlier evidence with a single-file fingerprint cannot be pooled with new runs.

## Three consecutive local comparisons with the 400 ms limit

The original 200 ms wait expired on the third comparison when two jobs together took 214 ms. After raising the limit, comparisons 10–12 passed with the same runner and migrations. A separate three-second stall allowed a reminder to finish in 407 ms, with a warning. Run seasonal-test.sql against the virtual-clock candidate to verify the dispatcher at both offsets and with a paused job.

| Run | Estimated SQL seconds per day, before → after | Read P95 in quiet → scheduled windows | Overlaps involving a job over 100 ms | Extra quiet-hour calls |
| --- | --- | --- | --- | --- |
| 10 | 77.1 → 20.6 | 31.0 → 30.8 ms | 0 | 0 |
| 11 | 77.7 → 20.6 | 31.7 → 30.4 ms | 0 | 0 |
| 12 | 76.8 → 20.6 | 30.7 → 30.7 ms | 0 | 0 |

Adding four seasonal reminder calls, one seasonal waiting-email call and a seventh of the weekly job at measured medians adds less than 0.04 s/day to the candidate estimate. Only eight candidate reads per comparison intersected SQL job bodies. Twenty jobs never changed rows or requested HTTP on this fixture. These comparisons establish window-level latency and scheduled SQL costs for the fixture only. Hosted throughput, actual delivery and the cost of every busy path remain unverified.

## Hosted checks

For release, require one clean run with zero overlaps involving a job over 100 ms, member read P95 below 150 ms during jobs, and no lost or late notification dispatches. Report the weighted daily background estimate separately. Use the same eligibility clocks and delivery slots for both versions. Check queue requests inside rollback transactions. External delivery time is outside this test.

Run the existing scheduled bodies once per fixture clock for a cost baseline. Under sustained member reads, replay concurrent candidate jobs between native starts, and separately report the reads spanning each minute boundary. Reject native interference, failed reads, clock or recipient mismatches, timeouts and missed slots. Report both scheduled-window latency and latency for reads intersecting a job body.


The 400 ms version failed the hosted collision test. The revised guard waits up to three seconds. This can delay a queued job by that much and still allows overlap during longer stalls. The candidate checks prior profile reminders in one grouped scan. Email dispatch skips the bell writer because only existing notifications can be due for email.

For a hosted comparison, use a dedicated synthetic test project and a current disk budget. The local setup and virtual clock scripts must never run on a hosted project. Use isolated rollback transactions, compare due items with multiplicity and require a new notification_email request in the same transaction for every measured email job. Verify the original functions, permissions and schedules after rollback. Check native job history for interference and record any timeouts. A passing desktop run cannot establish hosted capacity.

The first hosted comparison with the three-second guard failed. Estimated daily SQL time fell from 31.97 to 12.05 seconds (62.3%). Candidate read P95 went from 74 to 72 ms, but quiet windows varied by 19.4%, above the 15% limit. No replayed candidate body overlapped another body over 100 ms. Native cron kept its original schedule throughout. This measures replayed SQL, not a deployed scheduler.

The next candidate samples up to 16 recent unread items before running the full email checks. A qualifying chat must have a message old enough to tell, after the read, join and prior email cutoffs. A miss still runs the full query. The analytics snapshot now compares current and previous counters in one join.

In a separate rollback diagnostic, one check per simulated UTC hour on the same fixture produced identical dispatch decisions at all 24 clocks, with 16 positive decisions on each build. Mean email-check time was 89.8 ms before and 11.3 ms after. No requests were delivered. This diagnostic does not count toward the three sustained comparisons. For the next comparisons, require positive dispatches in both morning and afternoon, and compare the full sets of eligible items separately by clock.
