---
title: Faster cold loads on every page, especially Chat and Events
surface: Behind the scenes
type: improved
---
Opening any page from a link or a notification starts reading the member's own details at once, and fetches that page's code while the app starts. A conversation reads who is in it once instead of three times, and a room or topic asks for its photos in fewer requests.
Before, only Home started early: every other page waited for the whole app to download before it asked for anything, and its photos were asked for in several waves.

## Prompts

> We want to really focus on making the app load faster more consistently since we growing more now

> im more worried about all the pages especially chat and events but all of them
