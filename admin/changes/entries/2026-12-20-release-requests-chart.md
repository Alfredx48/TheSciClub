---
title: Releases draws each release's requests to the database, from the nightly speed check
surface: Admin
type: new
ux: medium
---
Admin › Releases has a new card, Requests to the database: for each release, and for what is on tests, how many requests a screen makes to the database in the nightly speed check, as bars you can switch by screen (Home, Peers, Chat, Events, Me, a topic, a big group, the reply box) and by opened fresh or reached by the tab bar. Before, those counts were only in each night's report on GitHub, and nothing in the admin site showed them.

![Before: Admin › Releases](shots/2026-12-20-release-requests-desktop-before.jpg)
![After: Admin › Releases](shots/2026-12-20-release-requests-desktop-after.jpg)
![Before: Admin › Releases, on a phone](shots/2026-12-20-release-requests-phone-before.jpg)
![After: Admin › Releases, on a phone](shots/2026-12-20-release-requests-phone-after.jpg)

## Prompts

> What is the nightly speed check?

Claude: explained that it counts the database requests Home makes each night and compares them with a baseline.

> Is there a chart of this in admin somewhere?

Claude: said there was none, and offered to add a chart of the nightly request counts to the Releases page.

> Yes that makes sense. can you do in in one of the agents, which is for admin site improvements.
