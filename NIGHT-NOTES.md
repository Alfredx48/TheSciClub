# Nightly load-test notes — `perf-c` (`perf-b` + non-overlapping SQL, realtime & frontend/PWA wins)

For the Free and Pro nightly load-test projects only. Do not merge or deploy to `main`, `tests`, `staging`, or live.

## What `perf-c` adds on top of `perf-b` (`96f8a302`)

Base: `origin/perf-b` (`96f8a302`, which includes `perf-a`, the four staging/db-relief cherry-picks, and per-member Broadcast `20261204150000`), leaving `perf-a` and `perf-b` untouched.

### 1. New migration: `supabase/migrations/20261204160000_set_based_hot_reads.sql`
- Undo: `supabase/undo/20261204160000.sql`
- Probe: `supabase/tests/set-based-hot-reads.sql`
- Non-overlapping SQL optimizations on top of `perf-b`:
  - **`public.event_attendees` (`security_barrier = true`)**: Direct `event_rsvps` + `events` + `members` join with `audience in ('public', 'club')` fast-path (avoids `browse_members` org `jsonb_agg`/injury subqueries; measured ~25× faster, -99% buffers).
  - **`public.browse_members` (`security_barrier = true`)**: Set-based org-badge CTEs + single-evaluation viewer & two-way block InitPlans (-86% buffers).
  - **`public.chat_room_stats` (`security_barrier = true`)**: Set-based per-room aggregations via `my_readable_room_ids()` (-89–93% buffers).
  - **`public.chat_topics_for`, `public.chat_topics_page`, `public.chat_topics_ranked`**: Set-based `view_count`, `unread`, `participant_ids`, `rank`, `score`, plus lazy InitPlans for anonymous-topic blocks (-73–87% buffers).
  - **`public.home_topics_shown`**: Full set-based rewrite across all 28 `p_show` × `p_sort` combinations (-82–90% buffers on `views` & `engaged`).
  - **`public.home_topics_ranked`**: Keeps anonymous-block lookups in lazy InitPlans (0 calls when no anonymous rows exist) and pre-aggregates reply picks by `topic_id`.
  - **`public.chat_post_view_counts` & `public.chat_post_scores`**: PK-first `requested` CTE so `chat_topics` is never scanned.
  - **`public.chat_unread_count`, `private.my_badge_counts_pass`, `public.chat_my_threads`**: Short-circuits already-read threads via `t.last_message_at > mine.last_read_at` so read conversations never touch `chat_messages`.
  - **`public.chat_authors` (`security_barrier = true`) & `public.events_to_ask`**: InitPlan block checks (-90% buffers on `chat_authors`) and restores `security_barrier = true` on `chat_authors`.
  - **`public.chat_mark_posts_seen(uuid[])`**: Single permission check + `NOT EXISTS` pre-filter to skip repeat write-lock checks.
  - **`public.map_peer_cities`**: Filters `members` directly instead of computing `browse_members` org `jsonb_agg`.
  - **Index cleanup (net `-1` index)**: Widens 3 hot composite indexes while dropping their narrower originals (`chat_posts_topic_time_id_idx`, `chat_post_boosts_post_time_idx`, `chat_messages_thread_time_id_idx`) and drops redundant `events_feed_id_idx`.

### 2. First-subscribe double-fetch elimination & delta conversation catch-up
- `src/lib/chat/read-receipts.ts`, `src/lib/chat/important.ts`, `src/routes/chat/room-page.tsx`, `src/routes/events/guest-list.tsx`: Add `onFirstSubscribe` no-ops so opening a screen does not immediately refetch what mount just read (reconnects and focus returns still reload).
- `src/lib/chat/threads.ts` & `src/routes/chat/thread-page.tsx`: Add lightweight `catchUp()` for `onFirstSubscribe` so opening a conversation no longer re-runs `chat_my_threads()` + a full 50-message page when the socket connects.

### 3. Frontend bundle, runtime, PWA & `link-preview` edge function
- Initial JS entry reduced by ~175 kB raw (~51 kB gzip) via lazy-loading heavy dialogs/sheets (`PhotoViewer`, `SharePostSheet`, `SharedEventCard`, `DebugPanelView`, `DisplaySheet`, `HomeSearchReading`, `HomeFilterSheet`, `InstallNudge`, `RequireMember` rare doors) and removing unused `tw-animate-css`.
- Service worker precache reduced from 192 entries (~3.2 MB) to 17 app-shell entries (~1.06 MB) with runtime cache-first immutable `/assets/*` caching.
- Early-start Home fetch enabled on `/` as well as `/home` (with updated CSP hash).
- Pooled `IntersectionObserver`s, $O(1)$ `Map`/`Set` render lookups (`reactions.byTarget`, thread/topic/home cards), zero-clone author snapshots, and coalesced `RouteChange` `MutationObserver`.
- `supabase/functions/link-preview/index.ts`: 7-day `cache-control` on uploaded preview images + parallel extra YouTube previews.

## Build flag and project settings for the night (NOT applied)

Same as `perf-b`:

1. Build the frontend with:
   ```bash
   VITE_LIVE_UPDATES=broadcast pnpm build
   ```
2. Apply migrations up through `supabase/migrations/20261204160000_set_based_hot_reads.sql` (and optionally deploy `copy-request-logs` and `link-preview` edge functions).
3. Same Free/Pro PostgREST (`db_pool: 6` Free / `10` Pro) and Auth (`db_max_pool_size: 4` Free / `6` Pro) pool recommendations as `perf-b`.
