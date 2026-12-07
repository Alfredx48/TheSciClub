---
title: Two requests the app repeated for nothing are made once
surface: Behind the scenes
type: fix
---
Somebody still filling in the joining form no longer sends a request on every keystroke: the "used the club today" note is for members, and a "not yet" now stands for a minute. A group's Important messages are read once when both of their live feeds ask at the same moment.
Before, the joining form sent about a thousand of those requests in a week, most within three seconds of the last, and a group's Important messages were read three times when the conversation opened and twice on every return to it.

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
