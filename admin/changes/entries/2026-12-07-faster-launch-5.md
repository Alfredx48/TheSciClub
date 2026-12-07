---
title: Faster cold loads on every page, especially Chat and Events
surface: Behind the scenes
type: improved
---
Cold-opening any page in the app now starts faster and goes through fewer sequential round trips: `index.html` starts the signed-in member row read on every route while keeping `home_feed` limited to `/` and `/home`; `App.tsx` preloads every lazy route chunk at startup using the route's own loader (including non-UUID event links and sub-routes); Conversations eliminate duplicate `chat_thread_members`, `chat_my_threads` and `chat_thread_important` reads on open and narrow first-subscribe message catch-up to messages newer than the newest shown; Event detail pages start `organization_follows`, `organization_join_requests` and `event_audience_hint` in parallel with the event read; photo signing coalesces requests per bucket over one animation frame and remembers refused copy markers across reloads; and lazy-loading `HomePage`, `HomeSearchReading` and `SuspendedScreen` trims the main bundle from 1,095 kB (333 kB gzip) to 754 kB (228 kB gzip).
Before, cold-opening a non-Home link waited for the full 1.1 MB main bundle before checking membership, missed route preloads on non-UUID event links, read `chat_thread_members` three times and `chat_my_threads`/`chat_messages`/`chat_thread_important` twice on Conversation open, waited on the event read before loading follows and audience hints, and split photo signing across multiple sequential waves.

## Prompts

> We want to really focus on making the app load faster more consistently since we growing more now

> im more worried about all the pages especially chat and events but all of them
