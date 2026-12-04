---
title: Faster start, lighter PWA updates, and cheaper database reads
surface: Behind the scenes
type: improved
---
Opening the app downloads less JavaScript, caches only the app shell on deploy, avoids duplicate live-connection reads on screen open, and runs hot Home, Events, Peers, Chat and badge queries set-based in Postgres.
Before, opening a screen fetched twice as realtime channels subscribed, deploys precached every route chunk, and several database views and functions ran per-row subqueries.

## Prompts

> Make my app/website/PWA 100x faster and more efficient

> Yes audit those Postgres RPCs/migrations next, or prepare these changes for tests following CLAUDE.md.

> Do all the changes you want on a different branch and I will have the bot test, test your optimization to see if the free supabase plan can do better with your speed ups and optimization
