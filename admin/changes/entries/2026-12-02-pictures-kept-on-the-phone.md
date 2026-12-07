---
title: A phone downloads each picture once and keeps it
surface: Behind the scenes
type: improved
---
A face, a photograph in Chat and a link's picture are now kept on the phone after their first download and drawn from there until they change, 600 pictures at most; signing out clears them. Who may see a picture is checked as before. The link to a face, a logo or a link picture is now good for a day, not an hour, and kept between opens.
Before, a picture was downloaded again whenever its address was renewed, which is every time the app was opened and every 50 minutes: in one week about 560 pictures were downloaded 11,600 times. The store app is unchanged for now.

## Prompts

> The app is feeling slow and it seems to get slower if more people are using it. If you were to rewrite the entire app, how could we make it faster? I heard a lot of people use rust these days.

> What I mean is completely change everything including the database. Should we be running our own database on our own server

> Do we currently log all the requests and how long it takes to fill them? If so, could you analyze them and see what the bottleneck is?

Claude: found that the database runs out of processor when about eight people use the app in the same few minutes, and proposed four steps: a bigger database machine, a cheaper badge count asked for less often, keeping photo links for reuse, and not asking for the same thing twice while a screen loads.

> We read the link every time it loads?

> Link photos should only be pulled once and saved at a low resolution

> Won't we know if someone removed a photo?  In which case we can show no photo or request a new one?

> Then keep them until they change, no week limit
