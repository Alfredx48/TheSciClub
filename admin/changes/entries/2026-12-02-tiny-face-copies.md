---
title: A face beside a name is drawn from a tiny copy of the photograph
surface: Behind the scenes
type: improved
---
A new photograph is stored with a third, tiny copy (160 pixels on its long side), and the face tiles beside names in lists, posts and conversations draw that one. A photograph without a tiny copy yet is drawn from its small copy, as before.
Before, every face tile, down to 24 pixels across, downloaded the 400-pixel copy, about five times the bytes. Photographs already in the club get their tiny copy from `pnpm reprocess-photos --tiny`, run once after the release.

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

> Can we keep all the badge photos stored as tiny images in the database instead of downloading the full image and shrinking it?

> Yes, do that and then push the staging
