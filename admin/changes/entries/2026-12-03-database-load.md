---
title: Every change shows the database load it adds, measured once released and guessed before
surface: Admin
type: new
ux: small
---
Each change in the change log has a Database load pill beside its size and tests: for a released change, the extra requests a day its database calls brought since the release, from the request logs; for one on tests or staged, a guess from the busiest live call beside each new one in the code. A week after a release the figure is saved for good, so it stays after the request logs move on. A tap lists each call and how its figure was come by, and a card at the top lists the changes that add 200 or more requests a day, 1% of all, or a call made once for each item.
Before, nobody could see what a change cost the database without reading the request logs by hand.

## Prompts

> Can we also start tracking the RPC impact of changes? Look at the trailing 7 days and see how many times a new function call or RPC to the DB was executed as a percentage of all RPCs that a change created or modified? If an RPC was modified, try to guestimate the impact as an RPC increase from before for that call.

> Can we also estimate RPC count impact before a change is pushed, so we can flag and figure out what is up?

> Let's put all these estimates on admin for everyone to see.

> Will we update numbers once the code is live?

Claude: said a released change keeps its figure for only 14 days, and offered to save each change’s figure for good once it has a week of data.

> Yes, keep a permanent record, and stage it
