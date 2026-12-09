---
title: Database load stops calling changes heavier than they are
surface: Admin
type: fix
---
A released change's load is now its calls' requests a day before and since, counted from when a call was first made; a call several changes released together touch is split between them; a feature a later release took out shows what it did while it ran and is no longer flagged; and a deleted file's calls count as taken out.
Before, it went by each call's share of all requests, so a release that cut a quarter of the club's requests made calls it left alone look like +300 to +600 a day; two changes released together were each given the same rise; and Online now still read +730 a day after it was removed.

## Prompts

> Is it true that these changes added database load or are they just measuring the wrong thing again one thing was just taken out and it said it added database load times we also took out the feature to see who is online

> Will these counts add any extra overhead, rpc, or server load to the live code or db?

> Okay do the fixes
