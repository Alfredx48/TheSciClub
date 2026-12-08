---
title: App speed splits actions when a member opens a new screen
surface: Admin
type: fix
---
Admin › Stats › App speed now starts a new action whenever a member opens a new screen, in addition to the existing 1-second quiet gap. Because `page_speed_samples` uses a random per-load visit id, samples only one visit in three, and has no screen-opened timestamp, the app now buffers each screen open on every visit (collapsing opening redirects) and flushes them on hide via `log_page_speed` into `public.screen_opens`, keyed by the same daily HMAC of the auth session id as `request_log.visit`.
Before, moving from Home to Events within a second merged Events' reads into Home's row, inflating Home's RPCs per page load and delay.

## Prompts

> What made the rpc count so high? At 5:42, 5:26, 5:09, 4:47

> I think both what about you? Answer don't do anything yet

> Prompt the other session to do with neon and check it's work until it's fixed
