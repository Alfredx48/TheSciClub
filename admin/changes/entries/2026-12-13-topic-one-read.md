---
title: Topics open with four requests and show everything at once
surface: Chat
type: improved
---
Opening a topic asks for the topic (with every post's score and view count, this visit counted in) and for its posts (with their reactions, likes, earlier versions and authors) in one round, then marks it read; who you blocked and what you reported are read once for the session, a new reply brings anything else missed, and the read after the live connection opens is gone. On the test project, with a made-up 150-post topic, one member opening it had everything on screen in about 200 ms instead of 450, ten at once in about 620 ms instead of 1,520, with 40 requests instead of 180; a live reply takes 3 requests instead of 14.
Before, the posts came first in about 145 ms (340 ms with ten at once), but their authors, reactions, likes, scores and view counts each came in later requests, 18 in three rounds, and each new reply read the whole topic again.

## Prompts

> create a claude worktree to improve topic thread load times. I think it's a similar problem to group chats, see readme [the handoff note from the group chat work]
>
> create the worktree, implement the fix, profile and test comparison against the test db creating a fake thread, don't merge into test branch yet though

Claude: made a first fix: opening went from 19 requests to 14, about 420 ms to 390.

> not good enough. why still so slow? list the 14 rpcs still needed

Claude: listed the 14 requests, explained that each costs a trip to the server whatever it does, and proposed four ways to cut them.

> whats diff between rpc and table read

Claude: both cost one trip; a function call can do more in it and write, a table read can bring related rows with it.

> are the posts paginated?

Claude: no, every post is read and drawn when the topic opens.

> after doing 1-4, what ist he proposed number of rpc calls?

Claude: six requests, only two of which hold up the screen, plus one read that catches up after the live connection opens.

> do we need the catchup tableread?

Claude: mostly not: a new reply can bring anything missed while the topic opened.

> drop it safely. implement the changes, test speeds with 10 users

Claude: stopped at the usage limit after the ten-member test showed the posts arriving later than before, though everything else came sooner.

> continue
