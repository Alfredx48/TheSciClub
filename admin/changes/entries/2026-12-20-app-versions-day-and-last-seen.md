---
title: App versions has a 1 day period and says when each version was last seen
surface: Admin
type: improved
ux: small
---
Admin › Stats › App versions can now show the last 24 hours as well as the last 7, 30 or 90, and under each version it says when a member's device was last seen on it ("today", "yesterday" or a date, in Pacific time). A store version now reads "Version 1.6, build 71" rather than "1.6 (71)". Before, the shortest period was 7 days and only a store version's first sighting was given.

![Before: Admin › Stats › App versions](shots/2026-12-19-app-versions-top.jpg)
![After: Admin › Stats › App versions](shots/2026-12-20-app-versions-top.jpg)
![Before: Admin › Stats › App versions, further down](shots/2026-12-19-app-versions-bottom.jpg)
![After: Admin › Stats › App versions, further down](shots/2026-12-20-app-versions-bottom.jpg)
![After: Admin › Stats › App versions, 1 day](shots/2026-12-20-app-versions-day.jpg)

## Prompts

This refines the App versions tab (2026-12-19-app-versions-tab), whose prompt was:

> can you add a tab under stats for App Versions that tracks what version of the app is being used.

Claude: made the tab live.

> Can we ad a 1 day option in the app versions tab. Also, note down the last date a particular version was seen.
