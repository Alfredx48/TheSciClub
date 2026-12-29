---
title: A co-host taken off an imported event stays off
surface: Events
type: fix
---
The nightly import adds a co-host only when it first gives an event its host. After that people's choice stays, and a new date in a repeating meeting takes the co-hosts of the date before it.
Before, a co-host that was taken off a Sonoma-Marin SCI Support Group meeting would have been put back every night.

## Prompts

Claude: said that if a group removes itself as co-host of an imported meeting, the nightly import adds it back.

> Have the nightly import not add it back if it was changed by a user.
