---
title: Opening the app counts the badges once, and Chat reads its names once
surface: Behind the scenes
type: improved
---
The first badge count waits, at most a second, for the tab bar's live updates to be listening, so it also covers anything that arrived meanwhile; Chat reads the people in its conversations and who started its rooms in one read.
Before, every opening counted the badges twice (the second about six seconds in, when live updates started listening), and Chat read names twice, once as each list arrived.

## Prompts

> yes have neon do some probes and tests keep working together to get the rpc's lower without losing any functionality i give you full agency
