---
title: Cut background reads, photo double-signing, and launch checks on Home and return
surface: Home
type: improved
---
Opening the club, scrolling Home, and returning to the app make fewer background requests: Home bumps seen view counts locally instead of rereading all 40 posts, caches the club survey for the session, waits until QuickAsk opens to fetch the full room list, and defers the email-confirmation, survey, and profile-card prompts until after first content. Face photos stay fresh for 30 minutes and only probe for changes while Peers is open; photo grids sign only the small or tiny copy shown and sign the full photo when the viewer opens; app handoff codes renew only while visible with a cooldown and Home Screen handoff cookies start only when the install steps open; version, service worker, and store update checks wait until after first content with return cooldowns; and launch notification restoration runs at most once a day unless permission or sign-in changes.
Before, scrolling Home re-read every card's view count on every seen batch, photo tiles signed both thumbnail and full sizes up front, and return-to-app and launch hooks fired several background checks on every visit.

## Prompts

> We want to really focus on making the app load faster more consistently since we growing more now
