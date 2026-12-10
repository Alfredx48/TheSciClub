---
title: The app keeps pictures it has shown and opens them from the phone
surface: iPhone app
type: improved
---
The store app now keeps each face, chat photo and link picture on the phone after showing it once, so reopening a chat or a screen draws them from the phone straight away, with no download. The club still checks once a day that the member may see each one, and a kept picture leaves the phone on sign-out, when access is lost, when it is taken off a message, or after two weeks unseen.
Before, the app downloaded a picture again whenever its link was renewed, at least daily and on many opens, because it had no place to keep pictures: iPhones were 82% of the pictures sent, over the plan's 5 GB a month. The website already kept them; it now also lets go of a photo taken off a message.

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
