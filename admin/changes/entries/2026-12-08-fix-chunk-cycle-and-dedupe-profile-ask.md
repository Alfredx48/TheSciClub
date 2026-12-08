---
title: Built scripts are checked for circular imports and duplicate profile-nudge code is removed
surface: Behind the scenes
type: improved
for: Remove circular events-shared chunk import, add cycle check, and deduplicate profile-ask hook
---
Removed the `events-shared` <-> `post-body` static import cycle in the Vite chunk configuration by letting `events-shared` include its own dependencies and keeping `event-words` out of that group, while adding a `scripts/check-chunk-cycles.mjs` check to catch any static chunk cycle after builds.
Also removed the unused duplicate `useProfileAsk` hook from `profile-card.tsx` so Home's deferred profile nudge logic lives in one place (`use-profile-ask.ts`).

## Prompts

> start with pulling the top cpu consuming queries from pro with the live data on it so its realistic
