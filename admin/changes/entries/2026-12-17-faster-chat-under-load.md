---
title: Group messages arrive faster while other members load Home
surface: Chat
type: improved
---
Group messages now reach other members' screens faster and with less database work: sending a message updates unread counters in a single pass without rewriting their index, skips reply/shared-post/link-preview triggers when a message does not use them, skips push enqueueing when everyone else is already viewing the conversation, and skips `@mention` lookups when a message has no `@`. In the app, the chat list updates straight from live message rows, unchanged message bubbles stop re-rendering, and Home prioritizes its first six cards while throttling redundant badge, survey and reload reads.
Before, concurrent Home reloads and multi-pass unread/trigger work inside every message insert could push group message delivery past a second on limited database resources, and the chat list waited up to 1.5 seconds before refreshing.

## Prompts

> Go ahead and continue where we left off using Claude Opus 5.5 agents to get latency below 500ms.

> Yes go ahead and install Docker and keep working until you get latency below 500ms.

> Are we able to do it on the supabase free plan?

> Go ahead and keep working until we can consistently get below 500ms on the free plan, discuss with antigravity neon to come up with more ideas keep working.

> Go ahead and work with neon to reduce the database work inside each message transaction. Keep working until it’s consistent.

> Should we add this to tests and then staging ?

> Go ahead and add it to tests and then staging. Keep working with neon until everything passes.
