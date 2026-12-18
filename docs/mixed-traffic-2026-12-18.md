# Mixed traffic on Supabase Free, 18 December 2026

## Setup

The web assets ran locally in one Chromium process with isolated sessions. Auth, REST, Postgres and Realtime ran on the hosted Free test project. The database had the chat changes through 20261217122000. The two Home preview functions from 20261217150000 were added for these tests. No live database was used. This measures warm sending and receiving. It excludes loading the web bundle from the public site and mobile network conditions.

Four group members each sent one message at the same time every 2.5 seconds. Three more members read along. All six recipients of each message counted, including other senders. Eight more browsers reloaded Home with staggered starts and a 1.5 second pause after each mount. Two cleared their feed and preview before navigation to keep fresh reads in the workload. Service workers were disabled. Each run used a fresh conversation, one seed message and one warm-up send.

Latency runs from the in-page send click to at least half the recipient's message text intersecting the viewport followed by an animation frame. This is a browser visibility proxy. Percentiles use nearest rank. A round waits for delivery before starting the next round, so results apply to this cadence only. A missing delivery fails the run. We also checked all seven unread counters against SQL history, fresh reads for all eight Home sessions, message refetches, REST errors and page errors.

## Results

| Build | Sends | Deliveries | P50 | P95 | P99 | Maximum | Survey checks |
|---|---:|---:|---:|---:|---:|---:|---:|
| Staging source | 192 | 1152 | 126.3 ms | 186.6 ms | 215.1 ms | 236.7 ms | 444 |
| Survey change | 192 | 1152 | 120.6 ms | 175.1 ms | 297 ms | 333.3 ms | 50 |
| Final local build | 288 | 1728 | 117.3 ms | 156.1 ms | 231.9 ms | 307.5 ms | 74 |

The first two runs used the same schedule. The trial changed only how soon Home repeats an empty survey check. No surveys were active. It stores only a member ID and check time in tab storage, clears them on shared cache invalidation, and rechecks after at most 15 seconds on a quick reopen. The database counted 452 survey calls including startup in the control and 58 in the trial. The browser counts exclude startup. The CPU and I/O load varied between runs, so the request reduction is more reliable than attributing the difference in delivery time to this change.

Across three consecutive 24-round windows the confirmation recorded P95 of 158.5, 157.3 and 153.5 ms. The P95 of each send’s slowest recipient was 169.8 ms. Realtime frames arrived at P95 115.5 ms. There were no live message refetches. The request count for surveys includes the short settling window in each run.

With seven idle chat members and eight Home reloaders, first-card response headers arrived at P95 76.6 ms and full feed headers at 120.8 ms. Under messaging the same figures were 68.1 and 83.8 ms. These durations end at REST response headers, before rendering. The windows were sequential, each about three minutes. Differences can include upstream variation.

The confirmation used the full build including the loopback analytics guard. Earlier local builds could load the club's visit-counting frame and may have added synthetic visits. The final idle control made zero requests to the visit counter. The admin charts were benchmarked separately.

An earlier attempt at two-second intervals hit the existing 30-per-minute protection on one sender after warm-up. One HTTP 429 prevented six deliveries. A separate diagnostic run recorded storage errors from trying to clear Home in embedded frames. Both are excluded from the clean runs above. The final harness touched only the Home document, and the rate limit stayed enabled.

## Where the database spent time

- In rollback-only inserts into a synthetic seven-person group, median trigger times after the first insert in each case were 0.123 ms for notifications with everyone viewing and 3.428 ms with six away (11 warmed inserts each). The corresponding total medians were 3.698 and 7.519 ms. The trigger timings exclude commit, actual push delivery and concurrent row lock waits. Sending to devices is already asynchronous. Keep eligibility, unread state and the push claim together in the transaction.
- The dashboard requested two separate trends over the same period. One grouped query visited 7,839 shared buffers versus 15,627 combined in the original plans. In a warm 30-day comparison it took 325 ms versus 528 ms summed across the two scans. These are database execution times. The original browser requests ran in parallel. The migration and undo were exercised in a rollback-only transaction with access checks and exact JSON comparisons against the original charts for 1, 7 and 30 days.
- A transaction-local table of up to 300 recent candidate IDs, room and author keys and rank scores saved 0.19 ms in the warmed median candidate selection (1.725 to 1.537 ms). The two selected IDs matched for 24 synthetic accounts. Only 25 topics qualified in this dataset. This is an optimistic estimate excluding rebuilds. A real cache would have to invalidate on room, author, topic, activity and rank changes and vote expiry, keep the member filters, and fall back if visibility removes candidates needed for the top 300. Keep the existing shared ranks and engagement counts. Never share rendered cards between members.
- During confirmation the database reported 96 MiB or more available memory. Samples showed at most 16 client connections against a 60-connection setting. No lock waits appeared at the sample points and the database temporary-byte counter did not increase. The host CPU counters showed about 16% non-idle time including 3% I/O wait. Host counters refreshed about once a minute. SQL connection counts were sampled about every ten seconds. These totals include other services and monitor activity. No evidence here explains an earlier prolonged stall.

Private updates, block checks, per-recipient authorization, read receipts and server reconciliation stayed enabled. This run does not establish maximum capacity or rule out brief stalls between samples. A longer run should record slow database statements, blocked sessions, I/O wait and memory together.
