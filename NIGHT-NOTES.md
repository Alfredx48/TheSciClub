# Nightly load-test notes — `perf-b3` (`perf-b2` rebased onto `origin/main` `7ca5cc90`)

For the Free and Pro nightly load-test projects only. Do not merge or deploy to `main`, `tests`, `staging`, or live.

## Base commit

- **Base:** `origin/main` **`7ca5cc90`** (2026-12-07; newest migration `20261207230000_topic_for_carries_is_question.sql`).
- **Source of optimizations:** `perf-b2` (`0e901948`), cleanly re-implemented on top of `7ca5cc90` so tonight's `main` fixes and features stay intact while measuring `perf-b2`'s remaining SQL, Realtime Broadcast, caching, and bug-fix wins.

## Migrations and undo files

All five migrations are numbered `20261208...` (strictly after `origin/main`'s newest `20261207230000`), and every migration has a matching undo script. Applying all five undos in reverse order (`20261208050000` → `20261208010000`) restores every modified function, view, policy, trigger, and cron job to `origin/main` (`7ca5cc90`).

1. `supabase/migrations/20261208010000_faster_badges_home_and_chat.sql` — Undo: `supabase/undo/20261208010000.sql`
   - `public.chat_authors`: `(select auth.uid())` initplan in the `member_blocks` subquery.
   - `public.my_badge_counts()` + `private.my_badge_counts_pass(integer)`: single `SECURITY DEFINER` pass with 300-row fast path (verified identical to `origin/main` across active, paused, blocked, blocker, and admin personas).
   - `public.chat_post_scores(uuid[])`: set-based aggregation over `chat_post_likes`, `chat_post_downvotes`, and `chat_post_boosts` (preserving the 14-day boost window).
   - `public.chat_mark_posts_seen(uuid[], text)`: single-join CTE writing both `chat_post_view_devices` and `chat_post_views`, preserving `origin/main`'s `returns setof uuid` signature and exact newly-counted semantics (`20261207080000`).
   - `public.chat_my_threads()`: single `SECURITY DEFINER` pass with reactions (`20261204160000`, 18-column shape), verified identical to `origin/main` across all personas.
   - `public.home_topics_ranked(integer)`: set-based ranking preserving `origin/main`'s 4-hour upvote/downvote lift window (`20261205110000`: `liked_at > now() - interval '4 hours'`, `downvoted_at > now() - interval '4 hours'`) and hidden anonymous topic/post filters (`private.my_hidden_anonymous_topic_ids()`, `private.my_hidden_anonymous_post_ids()`).
2. `supabase/migrations/20261208020000_background_jobs_storage_and_initplans.sql` — Undo: `supabase/undo/20261208020000.sql`
   - Spaces `notification-emails` and `watch-the-app` cron jobs to 15-minute cadences + adds `uptime_checks_asked_at_idx`.
   - `private.notification_emails_due(timestamptz)` / `public.notification_emails_send()`: avoids scanning `auth.users` or invoking the Edge Function when nothing is due.
   - `private.tidy_request_logs()`: shortens `request_log` retention to 3 days while preserving `delete from public.screen_opens where at < now() - interval '7 days';` (`20261207180000`).
   - Storage photo lookup indexes (`events_photo_path_idx`, `events_more_photos_idx`), `public.event_photo_is_mine_to_see(text)` using `public.can_see_event(e.id)` (matching `20261206210000` after Ask to join was removed), and inline `name not like 'events/%'` short-circuit on `storage.objects`.
   - Fixes 6 `auth_rls_initplan` policies on `public.chat_listing_prices` and `public.chat_thread_mention_only`.
3. `supabase/migrations/20261208030000_live_updates_by_member_broadcast.sql` — Undo: `supabase/undo/20261208030000.sql`
   - Consolidates `perf-b2`'s `20261204210000` + `20261204230000` + `20261204231000` into one migration.
   - `realtime.messages` SELECT policy (`private.live_update_may_join`): active members join only their own `member:<auth.uid()>` channel.
   - `private.live_member_sees_actor`: exact match for `private.my_hidden_member_ids()` (two-way block, preserving the admin exception when a member blocks an admin).
   - Set-based `private.live_broadcast_to_members(...)` inserting directly into `realtime.messages` (`payload || jsonb_build_object('id', msg_id)`, `extension = 'broadcast'`, `private = true`) with graceful `undefined_table` / `check_violation` warning handling if a daily partition is missing.
   - `private.chat_topic_watchers` + `public.chat_watch_topic(uuid)` / `public.chat_unwatch_topic(uuid)` (3-minute TTL, refreshed every 2 minutes while visible).
   - `public.chat_send_typing(uuid, text)`: set-based delivery capped to threads of `<= 25` members.
   - `z_live_update_*` triggers: instant `{"k":"paused"}` + watcher cleanup on pause; instant `{"k":"blocks"}` to both sides on block; statement-level transition-table triggers on `notifications` and `chat_thread_members` with `n is distinct from o` no-op suppression (one frame per `(member, table)` per statement); set-based row triggers on `chat_messages`, `chat_message_reactions`, `chat_important_messages`, `chat_important_acks`, `chat_posts` (resolving anonymous authors via `private.chat_anonymous_posts`), `chat_post_reactions`, `club_partners` (including `DELETE`), and `event_check_ins`.
   - All tables stay in `supabase_realtime` and `typing:<thread_id>` policies remain in place so older store apps continue working undisturbed.
4. `supabase/migrations/20261208040000_event_view_stats_for_event_creators.sql` — Undo: `supabase/undo/20261208040000.sql`
   - Fixes `public.event_view_stats(uuid)` so active event creators (`public.may_change_event(p_event)`) can read their own event's view stats without a 400 error.
5. `supabase/migrations/20261208050000_watch_realtime_partitions.sql` — Undo: `supabase/undo/20261208050000.sql`
   - Read-only `pg_inherits`/`pg_class` check inside `private.watch_the_app()` that opens/closes a `'realtime_partitions'` alert in `private.admin_alerts` and `private.current_admin_incidents()` if today's or tomorrow's (UTC) `realtime.messages_YYYY_MM_DD` partition is missing, surfaced in `admin/watch.tsx`.

## What was dropped or changed compared to `perf-b2`

- **Dropped `chat_post_home_meta` and its client wiring (`src/lib/chat/home-meta.ts`, Home-meta preloading in `likes.ts`/`reactions.ts`/`views.ts`/`home/page.tsx`) and custom `home_feed` rewrite:** `origin/main` (`20261207090000`, `59797b12`) now returns opening-post numbers (`score`, `my_vote`, `boost`, `view_count`, `like_count`, `my_like`, `reaction_counts`, `my_reactions`) directly inside `home_feed`. `perf-b3` leaves `origin/main`'s `home_feed` untouched.
- **Dropped duplicate frontend changes already on `origin/main`:**
  - Single `notifications` subscription in `src/components/install-nudge.tsx` (landed on `main` in `622eaafc`).
  - `RequireMember` own-row reuse (`OWN_ROW_FRESH_MS = 60_000`) and early member read (`8902444c`, `e46fdfca`). Kept `recheckOwnAccount()` in `src/lib/account.tsx` for `{"k":"paused"}`, and updated `RequireMember` to call `forgetSharedReads({ keepOwnRow: true })` on pause so club caches clear immediately while `<SuspendedScreen />` still reuses the freshly read suspended own row with zero extra reads.
  - `useChatRooms` and `useViewerEvents` module caches (`c6892351`). Kept `main`'s implementations, raised `ROOMS_FRESH_MS` from 2 min to 10 min, and wired `onDirectoryChanged(forgetChatRooms)`.
  - Badge first-subscribe gating (`e0fefe3c`) in `src/lib/badges.ts` is preserved intact alongside `perf-b2`'s `BADGE_JITTER_MS = 1500` jitter.
- **Adapted to `origin/main`'s schema changes:**
  - `home_topics_ranked` (`20261208010000`): kept `20261205110000`'s 4-hour upvote/downvote lift decay (old permanent boost did NOT come back) and hidden anonymous topic/post checks.
  - `chat_mark_posts_seen(uuid[], text)` (`20261208010000`): kept `20261207080000`'s `returns setof uuid` return value.
  - `private.tidy_request_logs()` (`20261208020000` + undo): kept `20261207180000`'s `delete from public.screen_opens where at < now() - interval '7 days';`.
  - `public.event_photo_is_mine_to_see(text)` (`20261208020000` + undo): switched from removed `can_browse_event` to `can_see_event` (`20261206210000`).
  - `src/lib/events.ts`: wired `eventsCache` (`EVENTS_FRESH_MS = 10 * 60_000`) directly to `origin/main`'s `onRsvpChanged` and `rsvpChanged()`, preserving `1dfeb170` (`events` table reads without `visible_events`) and `add4d762` (`fetchEventsByRefs`).
  - `netlify.toml`: added `data:` to `img-src` while keeping `origin/main`'s updated `script-src` hash.

## Build flag and Supabase project pool settings (NOT applied)

### 1. Client build switch (Broadcast is default ON)

Plain `pnpm build` (including `.github/workflows/site.yml` and Capacitor builds) ships per-member Broadcast by default:

```bash
pnpm build
```

To fall back to `postgres_changes` without reverting code:

```bash
VITE_LIVE_UPDATES=postgres_changes pnpm build
```

### 2. Recommended Supabase connection pool settings for test projects (not applied)

Recommended Free-size test project values (Pro-size can use `db_pool: 10`, `db_max_pool_size: 6` or match Free for apples-to-apples comparison):

```bash
# Inspect current settings first
curl -sS -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  "https://api.supabase.com/v1/projects/$PROJECT_REF/postgrest"
curl -sS -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  "https://api.supabase.com/v1/projects/$PROJECT_REF/config/auth"

# Set PostgREST db_pool = 6 and Auth db_max_pool_size = 4
curl -sS -X PATCH \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"db_pool": 6}' \
  "https://api.supabase.com/v1/projects/$PROJECT_REF/postgrest"

curl -sS -X PATCH \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"db_max_pool_size": 4}' \
  "https://api.supabase.com/v1/projects/$PROJECT_REF/config/auth"
```

## Verification (all local Docker Supabase + Vitest; no hosted projects touched)

- **`pnpm exec supabase db reset --local`:** applied every migration from scratch through `20261208050000`, exit 0.
- **Full 5-undo chain verification (`20261208050000` → `20261208010000`):** verified every modified function, view, policy, cron job, and trigger returns to an exact match with `origin/main` (`7ca5cc90`) with zero leftover triggers.
- **SQL probes against local Docker Supabase:**
  - `supabase/tests/perf-a-sql-equivalence.sql`: **21/21 PASS** (includes 4-hour vote decay fixtures, `chat_mark_posts_seen` `setof uuid` checks, and `my_badge_counts` / `chat_my_threads` / `chat_post_scores` / `home_topics_ranked` / `home_feed` / `chat_authors` / `event_photo_is_mine_to_see` / `notification_emails_due` row-for-row equivalence across active, paused, blocked, blocker, and admin personas + undos `20261208010000` & `20261208020000`).
  - `supabase/tests/perf-b-broadcast-privacy.sql`: **50/50 PASS** (RLS join policy, IDs-only payloads, instant pause & two-way block cut-off, open-topic watchers, read-receipt fanout cap `<= 10`, statement-level bulk dedupe & no-op suppression, set-based 26-member group fanout, typing cap `<= 25`, + undo `20261208030000`).
  - `supabase/tests/event-view-stats-creators.sql`: **8/8 PASS** (+ undo `20261208040000`).
  - `supabase/tests/watch-realtime-partitions.sql`: **9/9 PASS** (+ undo `20261208050000`).
  - Existing `origin/main` regression probes: `a-ranking-for-home-and-rooms.sql`, `a-reaction-shows-in-the-list.sql` (8 PASS), `home-feed-numbers.sql`, `home-reads-its-posts-in-one-request.sql`, `me-summary.sql`, `app-speed.sql`, `badge-counts-cheaper.sql` (68 PASS), `badge-counts-in-one.sql` (42 PASS), `unread-count-matches-list.sql` (9 PASS), `unseen-count-matches-list.sql` (4 PASS), `api-grants.sql`, `admin-attention.sql`, `suspended-reads-nothing.sql`, `asking-to-join-taken-out.sql`, `votes-and-boosts.sql`, and `who-is-typing.sql` all passed.
- **Storage API policy scripts (against local Docker Supabase):**
  - `scripts/check-photo-policy.mjs`: **33/33 PASS** (`All passed.`).
  - `scripts/check-chat-photo-policy.mjs`: **19/19 PASS** (`All passed.`).
- **`pnpm check` (`biome ci . && eslint . --max-warnings 0 && tsc -b --noEmit`):** **PASS** (0 errors, 0 ESLint warnings).
- **`pnpm test`:** **444/444 test files, 5,224/5,224 tests PASS**.
- **`pnpm build` (Broadcast default):** **PASS** (built cleanly with PWA + legal prerender).
