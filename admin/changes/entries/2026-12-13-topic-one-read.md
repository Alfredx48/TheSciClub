---
title: Topics open with fewer requests and keep up without reading the whole topic again
surface: Chat
type: improved
---
Opening a topic reads its posts with their reactions, likes and earlier versions in one request, and a new or changed post is read on its own, with the topic's reply count; the live connection's first catch-up asks only for posts newer than the newest shown. On the test project, with a made-up 150-post topic, opening it went from 19 requests and about 420 ms to 14 and about 390 ms, a new reply from 9 requests and about 320 ms to 2 and about 135 ms, and ten members opening it at once from 180 requests to 130.
Before, the screen read reactions, likes and earlier versions separately for every hundred posts, read every post again when the live connection opened, and read the whole topic, all its likes and its earlier versions again for each new reply.

## Prompts

> create a claude worktree to improve topic thread load times. I think it's a similar problem to group chats, see readme [the handoff note from the group chat work]
>
> create the worktree, implement the fix, profile and test comparison against the test db creating a fake thread, don't merge into test branch yet though
