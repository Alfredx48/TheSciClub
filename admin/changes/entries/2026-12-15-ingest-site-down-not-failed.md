---
title: Event import fails only when a site's page can't be read, not when the site doesn't answer
surface: Behind the scenes
type: improved
---
The nightly event import now fails only when a site's page loaded but its events couldn't be read. A site that doesn't answer, times out or has its own server error is listed at the end as "did not load" and tried again the next night.
Before, a site that was down for a night turned the whole run red, the same as a page that had changed and needed fixing.

## Prompts

> I didn't ask you to fix it but that's fine, the event jobs are gonna fail from time to time even a few days in a row if a website doesn't respond right?

Claude: Yes, a site that doesn't answer turns the run red until it's back. I can separate "didn't respond" from "unreadable" if you want.

> Can you also add the change that it only says failed if the page loaded but you couldn't get the info?
