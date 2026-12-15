---
title: Home loads a post's pictures as you scroll near it
surface: Home
type: improved
---
Home now loads the pictures and videos of its first two posts at once and the rest as you scroll near them (or reach them with the keyboard), so opening Home downloads about two thirds fewer pictures; every post, its text and its links are there from the start.
Before, opening Home asked for and downloaded the pictures of every post on it, even those nobody scrolled down to, which used data and slowed the club's database when several people opened the app at once.

## Prompts

> I have built the sci club an app for people with spinal cord injuries, this week we hit 100 users. The app at times gets very slow especially when multiple people are using it. I feel like i am just adding band-aids to the speed problem by trimming our rpcs and other speed fixes. Can you look at the code mostly the backend to see what our issue could be, If we should switch away from supabase, if we should change our backend architecture , change the language. we are currently on the free tier of supabase, we would like to stay on a free plan of any service or serve we use as the app is free. ignore any handoff documents, any AI documents, any claude documents just looks at code. let me know if you need any screenshots from supabase or the app or any info to help you.

[The thread's prompts on the separate chat database that followed are left out: that work is not part of this change.]

> Can we test it using the real account bots in the desktop?

Claude: found the delays came from the main database under load, and named next steps: Home's picture signing and downloads first.

> What comes next
> Investigate the remaining delivery delays.
> Test messaging alongside simultaneous Home feed activity.
>
> If needed use Claude opus 5.5 agents you are the lead engineer

Claude: listed four priorities, the first to reduce Home's picture signing and downloads.

> Keep going don't stop until you find major speed ups do 1,2,3, and then 4

> Okay do more testing until you are comfortable adding this to main

> For the home media optimization what differences will members notice?

> Do you recommend I add this to staging and push it now?

> Add it to staging
