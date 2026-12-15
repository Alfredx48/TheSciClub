---
title: The event import says which source failed and why
surface: Behind the scenes
type: improved
---
When the nightly event import fails, its last lines list each source that failed with the reason, and the run's page on GitHub shows them too.
Before, it ended with only "1 of 24 feeds failed.", and the reason was somewhere higher up in a long log.

## Prompts

Claude: Wojtek's other points (alerts on failing sources, duplicates, addresses, descriptions) are separate jobs I can take on.

> I didn't ask you to fix it but that's fine, the event jobs are gonna fail from time to time even a few days in a row if a website doesn't respond right?

Claude: A site that doesn't respond is noted as a failure each night and clears itself; this one was a page change that would not.

> At the bottom here in the ingest can you say which one failed and why
