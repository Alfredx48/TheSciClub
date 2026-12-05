# Nightly load-test notes — `perf-b2` (`perf-b` synced with `main` + fixes)

For the Free and Pro nightly load-test projects only. Do not merge or deploy to `main`, `tests`, `staging`, or live.

## Commits on `perf-b`

Base: `perf-a` (`3c571ffa`, which itself starts from `origin/main` `8fcddc87` + the four required cherry-picks + Branch A `2438fd0f`), plus Broadcast on top:

| Commit | Origin | Summary |
| --- | --- | --- |
| `fe9204d5` | cherry-picked `6658e778` (`db-load-relief`) | Query snapshot delta + 15 min cadence, staggered cron jobs, Chat `thread_id=in.(…)` filter (`20261204120000`) |
| `34566d12` | cherry-picked `693c1ea2` (`staging`) | Wheelie points counted nightly and when History opens (`20261203210000`) |
| `ba2f75fa` | cherry-picked `951239b9` (`staging`) | PL/pgSQL plan caching on `member_sees_event`, `is_member`, `is_admin`, `speaks_for` (`20261203235000`) |
| `4d0b3f6c` | cherry-picked `0bb69260` (`staging`) | Single-read `visible_events()` (`20261203200000`) |
| `2438fd0f` | `perf-a` | Branch A SQL (`20261204190000`, `20261204200000`), log filter, caches, quiet hidden tabs, single-call Home meta, own-row reuse, single `notifications` subscription, badge jitter, 1-in-10 page-speed sampling |
| `3c571ffa` | `perf-a` | `perf-a` `NIGHT-NOTES.md` |
| `29aea660` | `perf-b` | Per-member private Broadcast (`member:<uid>`), `{"k":"paused"}` / `{"k":"blocks"}` control frames, `chat_send_typing` RPC, `private.chat_topic_watchers` open-topic watchers, live read receipts capped to direct & groups `<= 10`, return-only `/chat` room & topic counts (`20261204210000`) |

## Migrations and undo files

Includes both `perf-a` migrations plus `perf-b`'s Broadcast migration (all strictly after `20261204120000`, newest across `origin/main`, `origin/tests`, and `origin/staging` as of 2026-12-03):

1. `supabase/migrations/20261204190000_faster_badges_home_and_chat.sql` — Undo: `supabase/undo/20261204190000.sql`
2. `supabase/migrations/20261204200000_background_jobs_storage_and_initplans.sql` — Undo: `supabase/undo/20261204200000.sql`
3. `supabase/migrations/20261204210000_live_updates_by_member_broadcast.sql` — Undo: `supabase/undo/20261204210000.sql`
   - `realtime.messages` SELECT policy (`private.live_update_may_join`): allows joining **only** `member:<auth.uid()>` when `public.is_active_member()`. No shared `thread:*`, `topic:*`, `room:*`, or `rooms` channels.
   - `private.live_member_sees_actor`: exact match for `private.my_hidden_member_ids()` (blocks both ways, keeping the admin exception when a member blocks an admin).
   - `private.chat_topic_watchers` + `public.chat_watch_topic(uuid)` / `public.chat_unwatch_topic(uuid)`: explicit open-topic registration (3-minute TTL refreshed every 2 minutes while visible, removed on hide/unmount/pause).
   - `public.chat_send_typing(uuid, text)`: sends typing frames on `member:<uid>` using the same active-member and two-way block recipient rules.
   - `z_live_update_*` `AFTER` triggers on `members` (`{"k":"paused"}` + watcher cleanup), `member_blocks` (`{"k":"blocks"}` to both sides), `notifications`, `chat_messages`, `chat_message_reactions`, `chat_important_messages`, `chat_important_acks`, `chat_thread_members` (live read receipts fanned out only for direct chats and groups of `<= 10`), `chat_posts` (resolves anonymous authors via `private.chat_anonymous_posts` because `z_live_update_chat_posts` runs alphabetically after `chat_posts_anonymous_writer`), `chat_post_reactions`, `club_partners` (including `DELETE` without unfiltered leak), and `event_check_ins`.
   - All tables stay in the `supabase_realtime` publication and the `typing:<thread_id>` policies stay in place so older store apps continue receiving `postgres_changes` updates undisturbed.

## Build flag and project settings for the night (NOT applied)

### 1. Client build switch (Broadcast is now the default)

Plain `pnpm build` (including `.github/workflows/site.yml` and Capacitor builds) now ships per-member Broadcast by default:

```bash
pnpm build
```

To roll back a build to `postgres_changes` without reverting code, set `VITE_LIVE_UPDATES=postgres_changes`:

```bash
VITE_LIVE_UPDATES=postgres_changes pnpm build
```

### 2. Supabase project connection limits (same as `perf-a`, not applied)

Measured on live (2026-12-03 via Management API): PostgREST `db_pool: null` (default — 11 idle backends observed) and Auth `db_max_pool_size: 10`.

Recommended test-night values (Free-size test project; Pro-size can use `db_pool: 10`, `db_max_pool_size: 6` or match Free for apples-to-apples comparison):

```bash
# Inspect current settings first
curl -sS -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  "https://api.supabase.com/v1/projects/<project-ref>/postgrest" | jq '{db_pool}'
curl -sS -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  "https://api.supabase.com/v1/projects/<project-ref>/config/auth" | jq '{db_max_pool_size}'

# Set Free-size pool limits for the night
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

# Restore defaults after the night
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

Also redeploy `copy-request-logs` if testing log-copy filtering during the night.

## What the robots won't show

- **Mixed-fleet transition (`postgres_changes` still in publication):** Because all tables stay in `supabase_realtime` for older store apps, Realtime's `realtime.list_changes` polling only drops to near-zero once **zero** connected clients hold `postgres_changes` subscriptions. During a `perf-b` night where every simulated robot runs the `VITE_LIVE_UPDATES=broadcast` build, zero `postgres_changes` subscriptions will be attached, so the test **will** measure the post-migration steady state; remember that on live, the full drop arrives only after older store apps upgrade (or are retired).
- **Quiet hidden tabs (`60 s` close on `member:<uid>`):** Simulated robots keep tabs foregrounded and won't show background-tab channel teardown.
- **Pause and block instant cut-off UX (`{"k":"paused"}`, `{"k":"blocks"}`):** Load-test robots don't pause/block live sessions mid-run; verified instead by SQL privacy probe and unit tests.
- **`organizations` `localStorage` persistence, `install-nudge.tsx` single `notifications` subscription, 15-min cron spacing, 3-day `request_log` retention, 1-in-10 page-speed sampling:** Same notes as `perf-a`.

## Probes and verification (all measured on local Docker Supabase + Vitest)

No hosted database (test or live) was touched. All SQL probes and storage policy checks ran against local Docker Supabase (`127.0.0.1:54322` / `127.0.0.1:54321`) after `pnpm exec supabase db reset --local`:

- **`supabase/tests/perf-b-broadcast-privacy.sql`:** **28/28 PASS.**
  - Verified `realtime.messages` RLS join policy (active joins only own `member:<uid>`; other members, shared `thread:*`/`rooms`, paused members, and `anon` all refused).
  - Verified active-member delivery carries IDs only (no message/post body text in `realtime.messages.payload`).
  - Verified pausing a member sends `{"k":"paused"}`, clears `private.chat_topic_watchers`, causes `realtime.messages` RLS to refuse `member:<uid>`, and from that moment delivers **0 frames** for messages, message reactions, posts, post reactions, notifications, read receipts, and typing (and paused member cannot emit typing).
  - Verified two-way block sends `{"k":"blocks"}` to both sides and from that moment delivers **0 frames** in both directions (shared group messages, reactions, normal AND anonymous posts in a watched topic, notifications, and typing), while unblocked group/topic members and an administrator blocked by a member (preserving `private.my_hidden_member_ids()` admin exception) still receive frames.
  - Verified open-topic watchers (`chat_watch_topic`) deliver only to active watchers of readable rooms (not to members who only have a recent `chat_topic_reads` row, and never closed-room posts to non-admins).
  - Verified read receipts fan out in direct chats and groups `<= 10`, and do NOT fan out to other members in an 11-member group (only the reader's own channel for badges).
  - Verified `supabase/undo/20261204210000.sql` applies cleanly inside the rolled-back transaction.
- **`supabase/tests/perf-a-sql-equivalence.sql`:** **28/28 PASS.**
- **`scripts/check-photo-policy.mjs`:** **33/33 PASS** (`All passed.`).
- **`scripts/check-chat-photo-policy.mjs`:** **19/19 PASS** (`All passed.`).
- **`pnpm check` (`biome ci . && eslint . --max-warnings 0 && tsc -b --noEmit`):** **PASS** (0 errors, 0 warnings).
- **`pnpm test`:** **427/427 test files, 5,143/5,143 tests PASS** (including new Broadcast routing, `{"k":"paused"}` / `{"k":"blocks"}`, unauthorized channel leave, return-only `chat_topics`/`chat_rooms`, and Broadcast `useTyping` RPC tests).

## Notes & caveats

- **Realtime `realtime.messages` partitions:** `realtime.send` writes to daily partitions of `realtime.messages` managed by Supabase Realtime (and emits a `WARNING` rather than failing a write if a partition is missing). Ensure Realtime is enabled/warmed on the test project before the load test starts so today's `realtime.messages` partition exists.
- **`chat_posts` / `chat_messages` refetch cost under Broadcast:** Because payloads carry IDs only, every active listener in a thread or open topic issues one PK/RLS read on arrival (`chat_messages` by `id`, `chat_posts` refresh, `reactions` by `target_id`). For a 50-member group or 50 concurrent topic watchers, that is up to 50 lightweight PK/index reads per write — replacing continuous `realtime.list_changes` WAL polling across all writes (measured 58% of DB time on live). The nightly run will directly measure the net tradeoff between `perf-a` and `perf-b`.
- **Typing RPC load:** Moving typing onto `chat_send_typing` trades shared `typing:<threadId>` Broadcast channels (which leaked typing frames across blocks/pauses) for one `SECURITY DEFINER` RPC per active typist every `SAY_EVERY = 3 s`. If a future stress test sees heavy concurrent typing in very large groups, raising `SAY_EVERY` to 4–5 s or capping typing fanout to groups `<= 25` is a one-line follow-up.
- **Local Docker storage-api note:** Same local Docker `bucketid_objname` index note as `perf-a` (local test harness only, not in any migration).
