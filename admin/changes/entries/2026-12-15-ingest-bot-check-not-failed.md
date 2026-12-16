---
title: The nightly event import tells a site's bot check from a broken page
surface: Behind the scenes
type: improved
---
When a site sends its bot check in place of its events, the import lists it as "did not load" and tries again the next night, and when a page cannot be read the run's log shows how that page began.
Before, two partners' sites sometimes sent GitHub a bot check page, which turned the whole run red as if their pages had changed, and the log never showed what had come back.

## Prompts

> look at the admin panel and see summarize recent event ingestion failures

Claude: found that the admin site shows nothing about the import, read its runs on GitHub instead, and could not open their full logs without a sign-in.

> Tell me what you need for me to give you a GitHub sign-in to read the full logs.

Claude: read the logs: one calendar has failed every night since Dec 10, and the earlier failures were other sites changing or not answering for a day.

> Is there anywhere on the admin panel that shows the status of the events ingestion pipeline?

Claude: said there is none, and asked whether to build a status panel.

> Create a Claude work tree and fix the events ingestion. Issues.

> Can you run this on a local DB? For this local test, set limits so that we don't scrape too much. Just a handful of events for each type to make sure we've tested all the changes. Only test the ones you've changed.

> Okay, what about the other feeds that failed? Pair Cliffhangers, Center for Independent Living, etc.

Claude: found that two sites on the same hosting fail on the same nights, most likely because their host sends GitHub a bot check page, and offered to log how an unreadable page began (1) and to count a bot check as "did not load" (2).

> Where is that log saved?

Claude: said it is the run's log on GitHub, kept 90 days by default, and nowhere in the club's own database or admin site.

> Okay, add 1 and 2. Also tell me what's the current status of the fixes. What branch is it on? Is it local or has it also been pushed?
