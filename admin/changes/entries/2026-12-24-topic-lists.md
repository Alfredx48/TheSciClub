---
title: Rooms and Home's other orders are lighter on the database
surface: Behind the scenes
type: improved
---
A room's list, a single post, and Home sorted or filtered another way now read view counts, rankings and your block list from what the database already keeps. The posts, their order and who can see them are the same.
Before, each list counted every view again for every post, ranked the whole room one post at a time and read the block list again for each post.

## Prompts

> My friend looked at this app and said there's a 10x+ performance win hiding in the runtime. Find it.
> Use lots of subagents to hunt everywhere it could be: startup, rendering, network, database, memory, background work. Measure what happens today before you propose anything. No number, no theory.
> When you're confident in one, give it its own agent and worktree to build the fix and measure before and after. Test the bad conditions too: huge accounts, slow networks, old devices, a dropped connection.
> File PRs for the wins you find.
