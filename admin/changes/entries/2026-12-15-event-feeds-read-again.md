---
title: Freedom Trax beach days are read from their new page
surface: Events
type: fix
---
Events reads a beach outing calendar's new layout, one card per outing, and takes a year a card gives as given. A calendar that is between seasons now counts as checked.
Before, the new layout was read as no outings at all, so new beach days would never have reached Events, and a calendar with nothing coming up looked as stale as a broken one.

## Prompts

> look at the admin panel and see summarize recent event ingestion failures

Claude: found that the admin site shows nothing about the import, read its runs on GitHub instead, and could not open their full logs without a sign-in.

> Tell me what you need for me to give you a GitHub sign-in to read the full logs.

Claude: read the logs: one calendar has failed every night since Dec 10, and the earlier failures were other sites changing or not answering for a day.

> Is there anywhere on the admin panel that shows the status of the events ingestion pipeline?

Claude: said there is none, and asked whether to build a status panel.

> Create a Claude work tree and fix the events ingestion. Issues.
