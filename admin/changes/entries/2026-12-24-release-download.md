---
title: A web app on the Home Screen takes a new version in one download
surface: Behind the scenes
type: improved
---
After a release, an app added to the Home Screen from the browser downloads the new version as one file, which takes seconds rather than most of a minute on a phone connection. If anything is wrong with that file, the app fetches its parts one at a time, as it did.
Before, it always fetched about 200 files one after another, and on a slow connection the screen could go blank for ten seconds while it did.

## Prompts

> My friend looked at this app and said there's a 10x+ performance win hiding in the runtime. Find it.
> Use lots of subagents to hunt everywhere it could be: startup, rendering, network, database, memory, background work. Measure what happens today before you propose anything. No number, no theory.
> When you're confident in one, give it its own agent and worktree to build the fix and measure before and after. Test the bad conditions too: huge accounts, slow networks, old devices, a dropped connection.
> File PRs for the wins you find.
