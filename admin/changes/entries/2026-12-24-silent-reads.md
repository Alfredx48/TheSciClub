---
title: A screen says so when the club does not answer, instead of loading for good
surface: Behind the scenes
type: fix
ux: small
---
When a connection dies without a word, a screen stops waiting after 20 seconds, says the club is not answering, and loads when its tab is tapped again; opening the app tries again by itself.
Before, Peers and Events stayed on their loading cards until the app was closed, and opening the app stayed blank.

![Before: Peers](shots/2026-12-24-silent-reads-peers-before.jpg)
![After: Peers](shots/2026-12-24-silent-reads-peers-after.jpg)
![Before: Opening the app](shots/2026-12-24-silent-reads-opening-before.jpg)
![After: Opening the app](shots/2026-12-24-silent-reads-opening-after.jpg)

## Prompts

> My friend looked at this app and said there's a 10x+ performance win hiding in the runtime. Find it.

> Use lots of subagents to hunt everywhere it could be: startup, rendering, network, database, memory, background work. Measure what happens today before you propose anything. No number, no theory.

> When you're confident in one, give it its own agent and worktree to build the fix and measure before and after. Test the bad conditions too: huge accounts, slow networks, old devices, a dropped connection.

> File PRs for the wins you find.
