---
title: No more blank screens right after an update
surface: Behind the scenes
type: fix
---
A part of the app asked for a moment before Cloudflare had it now gets "not found", kept nowhere, so the next try loads it.
Before, it got the site's start page instead, Cloudflare kept that for a year, and the screens needing that part stayed blank (on tests, December 4).

## Prompts

> Fix the Cloudflare cache problem so it can't happen again
