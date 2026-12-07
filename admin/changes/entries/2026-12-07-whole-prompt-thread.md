---
title: A change's prompts are the whole thread, from the one that started it
surface: Admin
type: improved
ux: small
---
Under a change, "prompts" now holds the whole conversation behind it: the prompt that started the work, with what was wanted and why, every correction and answer after it, and a short line for what Claude answered where the next prompt depends on it. Sessions read the prompts from their own record and check the entry against it, so a long conversation no longer loses its beginning.
Before, each session wrote the prompts down from what it still remembered, so many changes showed only the last refinements ("Tell the guests") and not what was asked for in the first place.

![Before](shots/2026-12-07-whole-prompt-thread-before.jpg)
![After](shots/2026-12-07-whole-prompt-thread-after.jpg)

## Prompts

> We need to make admin more useful. First off, we are not capturing the entire prompt thread. When I look at prompts it seems they are refinement prompts, but the initial prompt and reasoning is lost. Can we make sure to capture the full prompt thread?
