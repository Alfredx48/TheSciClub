---
title: Administrators hear when members cannot use the app
surface: Admin
type: improved
---
A robot signs in as a made-up member and opens Home, a conversation and an event, without being able to change anything. When it fails twice in a row, administrators get a push, and another when it works again. It is ready to run on the live app after every release.
Before, it ran only for the test site, and its failures were saved where nobody saw them.

## Prompts

> Yes, look into turning on the live member journey check

Claude: found it was never set up for live, that its failures reach nobody, and that it seldom runs; proposed a push, a run after each release, and a robot member on live.

> Why don’t we use the demo reviewers we already have on live

Claude: agreed, since the robot only reads, and proposed Demo Peer, paused during App Store review.

> Yes, go ahead with Demo Peer
