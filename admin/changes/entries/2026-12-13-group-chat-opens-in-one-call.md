---
title: A group chat opens in one call with its read mark and badges, its messages bringing their authors and mentions
surface: Chat
type: improved
---
Opening a conversation, or coming back to it, is now two requests side by side: one reads the conversation and its members, marks it read and counts the badges; the other reads the newest messages with their reactions, authors and the members their @names point to. Who you have blocked and what you have reported are read once per session (the topics change that came just before).
Before, opening a group also waited for the messages to save the read mark, about a second later recounted the badges, and read the authors and the mentioned members separately: about 9 requests when moving between conversations, now 4.

## Prompts

> create a new worktree to look into a problem with the group chat performance issue https://github.com/Alfredx48/TheSciClub/issues/5
>
> create the woktree, and then plan, don't code, debug. right now this is the slowest page to load, and crashes sometimes, on a large group message. seems to load 40+ for a given groupchat.

Claude: listed where the requests come from, read from the code and the live database's query timings.

> which db diid you test on?

> where did u get credentials

Claude: said the screen loads all your conversations to draw one header.

> The screen loads all your conversations to draw one header. threads.ts:478 calls chat_my_threads, which returns every conversation you're in, each with its newest message, an unread check and its latest reaction. It runs again on every refresh: coming back to the app, the live connection reconnecting, a block, a rename.
>
> Regarding this, is this for the group chat screen or the list of all chats for a user? i want to focus on the group chats.
>
>
>
> Also i logged into a test user on my chrome for tests.thesciclub.com

> i think there are multipe rpc calls?

> propose some fixes, along with the root cause of what that is fixing, don't fix yet.
>
> also propose some archtictures for the db structure to make chat more efficient

Claude: proposed fixes and database designs for chat.

> i thikn some of the queries themselves are taking a long time, not sure why.
>
> This is the list of requests live:
>
> [a pasted list of one conversation's requests on live, not kept]

> the problem probably isn't with supabase itself, but how we're using it. don't.

Claude: found that most queries are quick alone and slow only because they wait in line at open.

> zoom out. should we be doing this in another way? how is chat usually implemented with supabase?

Claude: described how chat is usually built on Supabase, and where the club's way of reading and listening differs.

> how do other apps handle blocks?

> how do otehr apps handle blockers mesesage reaching the blocked person

Claude: offered designs, the first being one conversation store fed by data rather than fetches.

> 1. One conversation store, fed by data rather than fetches. Load once with embedding, apply each live event as it comes, and catch up by cursor on return. This replaces F1, F3, F9 and most of F4 with a single design instead of patches.
>
> Let's talk about this change. Draw me a diagram in a web page for all the relevant rows or tables that are currently loaded for group chat. Use the exact name. Add a description for each as to what they hold or what they're used for. Then talk about how it will look after this change. And tell me how it would reduce the load times for the RPC calls.

> I think separately I want to somehow test why these RPC calls are taking so long while the actual database query is very short. Are you able to make the RPC calls against the test database directly? Like not through Chrome? Let me know what credentials you need.

> Okay, implement this change. Do not test on the test server nor the live server, only test on the local DB. Feel free to create new accounts on the local DB to test the group chats.

Claude: built the store and measured it on the local database: 11 requests on a first open, 8 on later ones.

> promised 3 reads, why 12?

> also when u say "2.7 seconds" above, is that mewasured via local db?

> why wait for badge counts? why is badge counts separate from the chat message? is that the "num people read this message "kind of hting?

> why is member_blocks and chat_reports requested, org dir queried?

> also out of those 1.2seconds, what was the latency graph like?

> how to profile this better on the actual supabase test server, doing multiple rpc calls in succession/parrallel? how to trace actual time spent on network roundtrip vs waiting on the query?

> Instruct me on how to give you a test account sign-in.

> What is the name of the test database? For tests thsciclub.com.

> can we create a new test supabase db to do this experiment

> give me the steps

> Try now. There's another organization called [another organization].

Claude: found that organization already holds the test project.

> I prefer to use the SCI Club existing project, but I need to know what changes you'll need to make to it before you do it. What do you propose?

Claude: proposed made-up robot members and one big group, and query plans turned on for the run, each with its undo.

> When you make those DB changes, how many actual SQL queries do you need? Are the 2000 messages added as one batch?

> Just want to understand, is the same strategy possible for batching the entire query for group messages to group multiple database calls into a single one?

> What if it was done through an edge function?

> When you seed the database for the robot workers, you're not going to delete anything, right? If that's the case, you can go ahead and do this and then revert it at the end as you planned, and run the latency profiling tests. Don't do the cleanup right away though, in case we want to do more tests.

Claude: reported that each request costs about 50–100 ms in the network and API and 1–3 ms in the database, that this change opens a group in about 140 ms instead of 210, and that one big nested read slows down far faster under load.

> How are you able to test this branch's 41 message read? I thought this branch needs to modify the DB significantly. Were the migrations done? In which case, were they undone?

> Explain to me again, what is this branch and what is the single nested read?

> Give me a before and after on what the database looks like and the interactions with that app or the tables for the specific group chat use case of this branch and the main branch. Use visuals.

> Yeah, but I thought the main thing that we were trying to redesign was to group the chat threads as one row. Isn't that a database redesign?

Claude: said each message is already stored once, and that the one thing copied per member is the live update.

> Okay, but earlier you gave me a document, or we talked about a database scenario where we only have one record of the conversation, and then each person is allowed to see that same one. And if there's blockers or people blocking other people, that would be handled app side rather than from the database. So the actual messages still get sent. Let's just talk about this scenario again with this bigger redesign, right? Give me the pros and cons of it. Isn't this how other apps are doing it? Why should we store 4 or n number of copies of the same chat? Ignore the issue with blocking people. Isn't this more expensive? Isn't it more RPCs? Isn't it more compute in terms of the database looking these up and writing to them?

Claude: weighed one live channel per conversation against today's update for each member, and offered to measure it.

> I see. Okay, well, keep the current design then. I think our app is read heavy versus write heavy, especially in group chats. More people read than write, so we should optimize for reading. Summarize your changes and commit in a way that I can see it in the admin dashboard. Don't push to test yet.

Claude: said opening a conversation saves the read mark, then recounts the badges about a second later.

> when viewing the messages, should it auto decrement the badge count client side, before even sending the rpc for the badge count?

> create a subagent to review the changes. one small note i saw, the earlier 100 const messages number is still there, is that unused? anyways look for other stuff too

Claude: said the review found two gaps on return: blocks made while away, and link cards filled in while away.

> Yes, fix them

Claude: said returning now makes one more read to check what is on screen.

> why is returning adding one more read?

> ignore the link card missing issue, this seems like a niche edge case, go back to the original 1 read

> can we reduce the rpc calls further?

> can the read mark be combined into the conversation and it's members rpc, and also return the badge count?

> is anatols read marks not in staging? or main?

> your blocks should be once per session, not every open. blocking and reporting is not common occurance, and it's acceptable to have a delay.
>
> combine members mentioned with @ and the authors name and faces with the messages

> don't put on tests branch yet. just give me a summary of the final rpc count

> Yes and plus chat_open_thread change as well, and build on top of the read marks anatol change
