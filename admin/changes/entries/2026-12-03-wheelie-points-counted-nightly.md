---
title: Wheelie points are counted once a night and when a member opens History
surface: Behind the scenes
type: improved
---
The stored totals behind Me's History card and the leaderboards are now counted once a night, and again for the whole club when a member opens their own History (at most once in five minutes). History itself still works a member's points out as it opens, so it is always current; the number on Me's card can be up to a day behind until History is opened.
Before, the database worked out every member's points every five minutes, day and night, whether or not anybody looked: 288 times a day on a small database machine.

## Prompts

> I thought we made a bunch of speed improvements and reductions in RPC counts for badges. I do not see the change on admiin

Claude: found that no part of the badge count is slow: the live database machine is short of memory, which slows every request.

> Why are we writing speed logs to the DB? We should be dumping it in logs we read off the server or something more efficient. I do not want to pay for a bigger instance until we figure out how to have 50 concurrent users on a fre instance

Claude: listed what loads the database, among it eight jobs that start in the same second every five minutes, and asked what to try first.

> We should only update wheelie points once a day or if a user clicks to go to history in their me tab
