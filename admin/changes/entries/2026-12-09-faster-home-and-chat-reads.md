---
title: Home, Chat, and photo checks do less work in the database
surface: Behind the scenes
type: improved
---
Home ranking, post scores, marking posts seen, the conversation list, author bylines, event photo checks, and listing/mention-only rules now run in set-based SQL passes with indexes and initplan lookups instead of per-row subqueries, returning the exact same results.
Before, loading Home, opening Chat, or signing member avatars ran repeated per-row lookups and full-table scans on events.

## Prompts

> What are the changes in 1 you want to have neon put on today’s main?

> What difference would members see for 1 live chat updates?

> Okay add those to staging
