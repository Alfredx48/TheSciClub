---
title: The Chat tab shares the tab bar's conversation listener instead of opening a second one
surface: Chat
type: improved
for: Reuse AppNav's chat_thread_members listener on the Chat tab
---
Opening the Chat tab now reuses the tab bar's live listener to notice when you are added to a new conversation, instead of opening a second copy of the same subscription.
Before, having Chat open held two identical subscriptions to your own conversation rows.

## Prompts

> start with pulling the top cpu consuming queries from pro with the live data on it so its realistic
