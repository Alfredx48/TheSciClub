---
title: The red dots are counted from a member's newest notifications
surface: Behind the scenes
type: improved
---
The count behind the Chat dot, the bell, the dot on Me and the app icon now reads a member's newest 300 notifications, and nothing at all when none is unseen. The numbers are the same.
Before, every count read all of the member's last 30 days of notifications; in the slowest five minutes of 2 December it was the largest single share of the database's time, about a second a count.

## Prompts

> The app is feeling slow and it seems to get slower if more people are using it. If you were to rewrite the entire app, how could we make it faster? I heard a lot of people use rust these days.

> What I mean is completely change everything including the database. Should we be running our own database on our own server

> Do we currently log all the requests and how long it takes to fill them? If so, could you analyze them and see what the bottleneck is?

Claude: found that the database runs out of processor when about eight people use the app in the same few minutes, and proposed four steps: a bigger database machine, a cheaper badge count asked for less often, keeping photo links for reuse, and not asking for the same thing twice while a screen loads.

> We read the link every time it loads?

> What is the badge count?
> Link photos should only be pulled once and saved at a low resolution

> Won't we know if someone removed a photo?  In which case we can show no photo or request a new one?

> Then keep them until they change, no week limit

> Go ahead an implement the recommendations made. 2-4 and whatever else you think is logical..

> Why does it have to re-read all notifications? Why not simply have a table with a flag for if a badge should be on or not. Why re-compute each time?
