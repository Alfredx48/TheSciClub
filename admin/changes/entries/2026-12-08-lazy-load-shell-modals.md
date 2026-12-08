---
title: The app downloads fewer background screens and pop-up sheets when it first opens
surface: Behind the scenes
type: improved
for: Lazy-load non-boot shell modals and rare screens out of the main bundle
---
Sheets and rare screens that are not shown when you first open the app — Display settings, the admin debug panel, the install nudge on phones, the suspended-account screen, the signed-out post wall, and the post-send notification prompt — now load only when they are actually needed.
Before, every visit downloaded and parsed all of them before the first screen could appear.

## Prompts

> start with pulling the top cpu consuming queries from pro with the live data on it so its realistic
