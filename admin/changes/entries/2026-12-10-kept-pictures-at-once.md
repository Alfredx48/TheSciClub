---
title: Pictures already on your phone or computer show at once, without a check first
surface: iPhone app
type: improved
---
A face, chat photo or link picture the app or website already keeps is now drawn straight away, without first asking the club's storage to sign it again; only pictures not kept yet are asked for. A once-a-day background check still lets go of any the member may no longer see, and a photo seen removed from a message leaves at once.
Before, the first open each day waited on the club's slow database to renew every picture's link before drawing pictures already on the device.

## Prompts

> We are over our supabase usage, can you identify the top 10 reasons for usage?

> I think our data is over the 5gb limit

Claude: asked whether to make the photo changes, including chat photo links lasting 24 hours instead of 1.

> I can just use the changelog. Can you optimize how we use pictures as you mentioned. What is this link refresh in chats? Is it so we update the pictures in chats or something?

> How much savings do you anticipate with these changes to how photos are treated?

Claude: about 2 GB a month more, but most only once a new iPhone app is out; moving photos to another server or Supabase's paid plan were other ways.

> Do we store these photos in our database and send them? Could we put the photos on some server and just send links from supabase?

> I want to use the free plan for as long as we can. So that is not an option right now. What is this privacy concern? If I wanted to share a picture from a private chat I would likely just take a screenshot and share that. There is no way in the app to get a link to a photo. If I am on desktop I assume one could get a link to a picture, but it is much easier to just take a screenshot, so I am not exactly sure what we are saving here and what the concern is?

Claude: offered public permanent links, or keeping photos private and having the app keep pictures by name (option 1), as large apps do.

> Why did we even do this in the first place? What was the motivation? What do other apps do?

> How are the photos private in option 1? If the user downloads them, won't they have access to the downloaded picture after it has been deleted?

Claude: asked whether to build option 1, with the app letting go of a photo when it is deleted, its chat is left, or the member signs out.

> yes, build option 1 and put it on staging. This seems like a good fix. Will it also help with load times as now pictures will be stored locally?

Claude: built it and put it on staging; said renewing links now only checks access and costs about 100 MB a month.

> Why do we need to update the links? Can we just push deletes and keep the links static?

Claude: explained the app already drops a photo it sees removed, and that static links would be public ones.

> What is the purpose of renewing the links? Won't it be faster to just keep things as they are and update when deleted?

Claude: agreed, and asked whether to draw kept pictures at once on the app and the website, checking access once a day in the background.

> yes, do it and update staging
