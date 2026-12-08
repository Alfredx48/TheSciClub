---
title: No more blank screens right after an update
surface: Behind the scenes
type: fix
---
A part of the app asked for a moment before Cloudflare had it now gets "not found", kept nowhere, so the next try loads it.
Before, it got the site's start page instead, Cloudflare kept that for a year, and the screens needing that part stayed blank (on tests, December 4).

## Prompts

Claude: reported that the test site’s pages would not load until the bad copies of the app’s files that Cloudflare had saved were cleared.

> Fix the Cloudflare cache problem so it can't happen again

> Is this change for tests or the live site too?

> So what is the consequence of not doing this?

Claude: said the first fix did nothing because Cloudflare answers a missing file before the club’s own code runs, and asked whether to send scripts and styles through that code.

> Yes, do it
