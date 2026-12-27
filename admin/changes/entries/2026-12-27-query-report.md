---
title: Query timings stay visible without request logs
surface: Admin
type: fix
ux: small
---
In Speed & logs, choose a time under Server and press Look to see which database queries took the most time, even when no requests were kept.

Previously the empty request report hid the query timings too.

![Before: Server](shots/2026-12-27-query-report-before.jpg)
![After: Server](shots/2026-12-27-query-report-after.jpg)

## Prompts

> Go ahead and put Fix 4 on tests and start Fix 5.

> What do you recommend we do about the 91 MB and increased log scanning?

> We stopped the logging and there have been changes since we last worked, so get up to speed. Read any thread or info you need. Read only.

> Go ahead with your recommendations and work with Neon and Opus 5.6 on the revised Fix 5.

> Go ahead with your recommendations and put Fix 5 on tests and ask the nightly load test thread to check your work and test it against real bots.
