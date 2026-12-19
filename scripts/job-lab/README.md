# Background jobs on a small database

## What changed

Two SQL migrations against 8a1d0305. No Edge deployment, new service or new table.

* 20261219010000 resolves each combination of state and coordinates once per channel. It checks confirmed email addresses in bulk and uses the same consent, opt-out, mute, membership, quiet-hour and repetition rules. Keep the email eligibility predicate in sync with confirmed_email and email_unproven. An already emailed item alone cannot start a delivery.
* 20261219020000 moves the email poll one minute later and the query snapshot eight minutes later. Existing five- and fifteen-minute cadences stay intact. One transition interval can be longer, so avoid a change during an incident. The link retry slot, five-minute event reminders and monitoring cadence stay put.
* Fifteen scheduled SQL commands take one transaction lock. A second command waits, keeps its original transaction time and runs when the first commits or rolls back. A long-running job can therefore delay other tasks and use a waiting connection. This does not cover asynchronous HTTP work, autovacuum, manual calls or every maintenance command. Scheduler timestamps include waits, so simultaneous process start times do not imply concurrent work.
* The nightly Wheelie refresh claims the same five-minute marker as History. The hourly winner check still retries on failure and still judges eligibility when it runs. Do not postpone this until the following day.
* The reminder and waiting-email schedules exclude 40 and 11 invocations per day respectively that always fell in quiet hours on a UTC scheduler. The remaining hours cover both Pacific offsets. The SQL still rejects up to five off-season calls daily. Polls can find no work. Removing every empty check would require a reliable way of waking each job when work arrives.

## Test results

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

Inspect cron.job schedules, commands and paused flags. Apply both migrations in order in one transaction on a test database and compare the inventory again. Custom commands remain unchanged. Check for long lock waits, missed reminders, double deliveries and accurate dashboards. Compare equal traffic and the same scheduled work across a full cycle with real cron and the API layer. Record completed work, database and member P95, active swap, disk I/O, lock waits and failures. Separate clock time waiting for the guard from time doing work. Restore 20261219020000 then 20261219010000 if needed. The latter restores main's functions. Save alternate branch definitions first if they differ.

## Independent validation and concurrent starts

An independent local reviewer compared both versions with two clients at ten read transactions per second, alternating quiet minutes and minutes of continuous back-to-back jobs. In the final comparison all 42,311 job calls succeeded, no member reads failed and no lock waits were sampled. The worst one-minute read P95 was 82 ms. In the clean candidate run the pooled P95 rose 8.6% during work. The second candidate run had unusually slow quiet windows, so it cannot establish repeatability. The reviewer estimated about 80% lower daily weighted processing time. One unweighted pass of all jobs measures a different mix.

Run windows.py on the isolated final B clone after the other replay. It reproduces the job starts from ten weekday UTC minutes at 16:00 through 16:09, each paired with a quiet minute in alternating order. The SQL clock stays at test time, so the simulated start schedule cannot reproduce all daytime payloads. The 17 job calls are rolled back and simultaneous starts use separate connections. Member requests use the authenticated read mix in read.sql. Across 20 measured minutes, P95 was 30.360 ms for 6,065 quiet reads and 30.356 ms for 6,030 reads in scheduled minutes. The highest minute was 31.556 ms. A retrospective sample using the log filename timestamp as an approximate clock origin gave 31.09 and 31.48 ms for the first second around the starts (94 and 77 reads respectively). Treat that small sample as diagnostic. The script now captures that slice directly.

These checks exclude browser, network, actual pushes, external functions and the hosted resource limits. A dedicated test database with fewer recent notifications spent only about 39% of its scheduled elapsed time in the email job over a 24-hour observation. The local savings cannot establish the same percentage there or a change in maximum member capacity.
