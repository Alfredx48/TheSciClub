---
title: Members' photos show on the map again
surface: Peers
type: fix
ux: small
---
A member who is the only one in their place shows on the map as their photo, every time the map is opened.
Before, their box said 1 once the device had kept the photo: from the second visit on the website, and always in the Android app. The iPhone app has the same rule.

![Before: Peers map](shots/2026-12-26-map-kept-faces-before.jpg)
![After: Peers map](shots/2026-12-26-map-kept-faces-after.jpg)

## Prompts

> Can you make two robots for each test and run them through WebKit, Firefox, Android Studio and iOS? For iOS use GitHub Actions.

Claude: the robots found two bugs that are already live, a reaction counted twice and faces missing on the map; asked whether to put both fixes on tests.

> Why didn’t we catch those bugs on the previous load tests / click-through / bug-finding bots?

Claude: said the older robots accepted any number and never kept a photograph, and offered to update them.

> Yes, update the bots and put both fixes on tests.
