# Nightly load-test notes — `perf-a`

For the Free and Pro nightly load-test projects only. Do not merge or deploy to `main`, `tests`, `staging`, or live.

## Commits on `perf-a`

Base: `origin/main` (`8fcddc87`), with the four required commits cherry-picked in order, then Branch A's changes on top:

| Commit | Origin | Summary |
| --- | --- | --- |
| `fe9204d5` | cherry-picked `6658e778` (`db-load-relief`) | Query snapshot delta + 15 min cadence, staggered 5-min cron jobs, Chat `thread_id=in.(…)` filter (`20261204120000`) |
| `34566d12` | cherry-picked `693c1ea2` (`staging`) | Wheelie points counted nightly and when History opens (`20261203210000`) |
| `ba2f75fa` | cherry-picked `951239b9` (`staging`) | PL/pgSQL plan caching on `member_sees_event`, `is_member`, `is_admin`, `speaks_for` (`20261203235000`) |
| `4d0b3f6c` | cherry-picked `0bb69260` (`staging`) | Single-read `visible_events()` (`20261203200000`) |
| `2438fd0f` | `perf-a` | Branch A SQL (`20261204130000`, `20261204140000`), Edge Function log filter, client caches, quiet hidden tabs, single-call Home post metadata, own-row reuse, single `notifications` subscription, badge jitter, 1-in-10 page-speed sampling |

## Migrations and undo files

Newest migrations in this branch (strictly after `20261204120000`, which is the newest across `origin/main`, `origin/tests`, and `origin/staging` as of 2026-12-03):

1. `supabase/migrations/20261204130000_faster_badges_home_and_chat.sql`
   - Undo: `supabase/undo/20261204130000.sql`
   - Changes:
     - `public.chat_authors`: wrap `public.is_member()` and `auth.uid()` in `(select ...)` initplans.
     - `private.my_badge_counts_pass(integer)` + `public.my_badge_counts()`: single `SECURITY DEFINER` pass computing `chat_unread`, `unseen`, `unseen_outside_chat`, and `icon_kinds` (preserving exact fallback when the 300-row window is full).
     - `public.chat_post_scores(uuid[])`: set-based aggregation instead of per-row `private.chat_post_score(p.id)`.
     - `public.chat_mark_posts_seen(uuid[], text)`: single materialized join for both `chat_post_views` and `chat_post_view_devices`.
     - `public.chat_my_threads()`: `SECURITY DEFINER` with explicit active-member and two-way block checks (keeping the exact `my_blocked_member_ids()` vs `my_hidden_member_ids()` distinction for direct threads).
     - `public.home_topics_ranked(integer)`: set-based ranking and reply scoring replacing per-row `private.chat_topic_rank` and `private.chat_post_score`.
     - `public.home_feed(text, text, integer)`: single `chat_authors` join instead of correlated per-topic/per-reply subqueries.
     - `public.chat_post_home_meta(uuid[])`: new `SECURITY DEFINER` RPC returning Home's likes, scores, reactions, and view counts in one call (client falls back on `PGRST202` for older schemas).

2. `supabase/migrations/20261204140000_background_jobs_storage_and_initplans.sql`
   - Undo: `supabase/undo/20261204140000.sql`
   - Changes:
     - Reschedules `notification-emails` (`1-59/15 * * * *`) and `watch-the-app` (`4-59/15 * * * *`) to every 15 minutes; adds early exit in `public.notification_emails_send()` and already-emailed pre-filter in `private.notification_emails_due()`.
     - Adds `private.uptime_checks(asked_at desc)` index.
     - Trims raw `public.request_log` retention in `private.tidy_request_logs()` from 7 days to 3 days (`request_log_5min` stays 90 days; `query_stats` stays 30 days).
     - Adds `events_photo_path_idx` (partial btree) and `events_more_photos_idx` (partial GIN `jsonb_path_ops`), replaces `e.id::text = split_part(...)` with UUID PK lookup in `public.event_photo_is_mine_to_see(text)`, and short-circuits `name not like 'events/%'` inline on `storage.objects`'s `"a signed-in account reads the photographs it may see"` policy.
     - Wraps `auth.uid()` and `is_active_member()` in `(select ...)` on all 6 remaining `auth_rls_initplan` policies (`chat_listing_prices` and `chat_thread_mention_only`).

Also redeploy the `copy-request-logs` Edge Function on the test project if you want the log-copy filter (`OPTIONS` and `GET storage:sign` skipped) active during the run.

## Project settings to change for the night (NOT applied)

Connection limits are Supabase project settings, not migrations. Measured on live (2026-12-03 via Management API): PostgREST `db_pool: null` (default — 11 idle backends observed) and Auth `db_max_pool_size: 10`.

Recommended test-night settings (Free-size test project; on Pro-size, you can keep `db_pool: 10`, `db_max_pool_size: 6` or match Free to compare apples to apples):

- **PostgREST (`db_pool`):** `6` (Free) / `10` (Pro)
- **Auth (`db_max_pool_size`):** `4` (Free) / `6` (Pro)

Apply via the Supabase Management API (replace `<project-ref>` with the test project ref; never run against live):

```bash
# 1. Inspect current values first so you can restore them after the night
curl -sS -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  "https://api.supabase.com/v1/projects/<project-ref>/postgrest" | jq '{db_pool}'
curl -sS -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  "https://api.supabase.com/v1/projects/<project-ref>/config/auth" | jq '{db_max_pool_size}'

# 2. Set Free-size connection limits for the night
curl -sS -X PATCH \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"db_pool": 6}' \
  "https://api.supabase.com/v1/projects/<project-ref>/postgrest"

curl -sS -X PATCH \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"db_max_pool_size": 4}' \
  "https://api.supabase.com/v1/projects/<project-ref>/config/auth"

# 3. Restore defaults after the night
curl -sS -X PATCH \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"db_pool": null}' \
  "https://api.supabase.com/v1/projects/<project-ref>/postgrest"

curl -sS -X PATCH \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"db_max_pool_size": 10}' \
  "https://api.supabase.com/v1/projects/<project-ref>/config/auth"
```

## What the robots won't show

- **Quiet hidden tabs (`HIDDEN_CLOSE_MS = 60_000`):** Simulated robots keep their tabs foregrounded/active, so the load test will not show the real-world reduction in idle Realtime subscriptions from backgrounded browser tabs or phone lock screens.
- **`organizations` `localStorage` persistence (`15 min`):** Robots that start each session with a fresh browser profile won't get cross-reload hits from `localStorage`, only in-session hits across tab switches.
- **`install-nudge.tsx` duplicate `notifications` subscription removal:** Only affected iPhone mobile-browser sessions (where `InstallNudge` watched `notifications`); desktop/headless robots won't show that extra channel saved unless emulating iPhone Safari.
- **15-minute cron interval relief (`notification-emails`, `watch-the-app`) and 3-day `request_log` retention:** Short load-test runs (~15–30 min) will see fewer cron spikes, while the smaller `request_log` table and lower vacuum/WAL churn show up over multi-day operation.
- **Page-speed sampling (`1 in 10`, down from `1 in 3`):** Visible on longer runs as ~70% fewer `log_page_speed` writes (estimated from the sampling ratio).

## Probes and verification (all measured on local Docker Supabase + Vitest)

No hosted database (test or live) was touched. All SQL probes and storage policy checks ran against the local Docker Supabase stack (`127.0.0.1:54322` / `127.0.0.1:54321`) after `pnpm exec supabase db reset --local`:

- **`supabase/tests/perf-a-sql-equivalence.sql`:** **28/28 PASS.** Verified exact row-for-row NEW = OLD equivalence (running both `supabase/undo/20261204130000.sql` and `supabase/undo/20261204140000.sql` inside the rolled-back transaction) across an active member, a paused (`suspended`) member (0 rows / empty), both sides of a block (including a shared group, direct chat, and anonymous post), an administrator (closed room + admin block exception), and `anon` (refused with `42501` on all 9 functions/views). Also verified `chat_post_home_meta(uuid[])` matches the 4 separate Home calls row-for-row, and `chat_mark_posts_seen(uuid[], text)` writes both tables with identical visibility rules.
- **Existing SQL probes:** `unread-count-matches-list.sql` (all PASS), `unseen-count-matches-list.sql` (all PASS), `badge-counts-in-one.sql` (all PASS), `badge-counts-cheaper.sql` (all 59 personas PASS across every mutation), `a-ranking-for-home-and-rooms.sql`, `suspended-reads-nothing.sql`, `private-event-cover-and-title.sql` — all passed.
- **`scripts/check-photo-policy.mjs`:** **33/33 PASS** (`All passed.`).
- **`scripts/check-chat-photo-policy.mjs`:** **19/19 PASS** (`All passed.`).
- **`pnpm check` (`biome ci . && eslint . --max-warnings 0 && tsc -b --noEmit`):** **PASS** (0 errors, 0 warnings).
- **`pnpm test`:** **427/427 test files, 5,139/5,139 tests PASS.**

## Notes & caveats

- **Local Docker storage-api mismatch:** During local verification, `postgres:17.6.1.171` initialized with `storage.migrations` #72 (`drop-bucketid-objname-index`) while `storage-api:v1.73.1` runs with `DB_MIGRATIONS_FREEZE_AT=objects-null-version-index` and emits `ON CONFLICT (name, bucket_id)`. Recreating `bucketid_objname` in local Docker Postgres (not in any migration) was needed solely so the local `storage-api` container could accept uploads for `check-photo-policy.mjs` and `check-chat-photo-policy.mjs`. Hosted Supabase keeps its Postgres and `storage-api` versions in sync.
- **Paused member UX delay vs DB enforcement:** Reusing `members` own-row in `RequireMember` for 60 s (`OWN_ROW_FRESH_MS`) saves one `members` read on every tab switch. Every database read still enforces `is_member()` / `is_active_member()` immediately with 0 delay, and `RequireMember` now clears `forgetSharedReads()` + `resetAttachmentUrls()` as soon as `status !== 'member'`. The Pause screen itself may wait up to 60 s on `perf-a` until the next stale own-row read; `perf-b` closes that UI delay to <1 s via the `{"k":"paused"}` push on `member:<uid>`.
- **`postgres_changes` still active on `perf-a`:** This branch keeps all `postgres_changes` subscriptions (with separate `INSERT` and `UPDATE` bindings — no `event: '*'`) so `perf-a` isolates every non-Broadcast gain. Branch `perf-b` adds per-member Broadcast on top.
