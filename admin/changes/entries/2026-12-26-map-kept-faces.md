---
title: Members' photos show on the map again
surface: Peers
type: fix
ux: small
---
A member who is the only one in their place shows on the map as their photo, every time the map is opened.
Before, their box said 1 where the device had kept the photo: always in the Android app, and on the website when coming back a day or more later. The iPhone app has the same rule.

![Before: Peers map](shots/2026-12-26-map-kept-faces-before.jpg)
![After: Peers map](shots/2026-12-26-map-kept-faces-after.jpg)

## Prompts

> Put 10, 14, 15, 17, 18 and 19 on tests, then tell me what to try to test them.

> Can you make two robots for each test and run them through WebKit, Firefox, Android Studio and iOS? For iOS use GitHub Actions.

Claude: the robots found two bugs that are already live, a reaction counted twice and faces missing on the map; asked whether to put both fixes on tests.

> Why didn’t we catch those bugs on the previous load tests / click-through / bug-finding bots?

Claude: said the older robots accepted any number and never kept a photograph, and offered to update them.

> Yes, update the bots and put both fixes on tests.
