---
title: A tapped notification always reaches its message
surface: Chat
type: fix
---
Tapping a notification for a conversation that was already open now waits for what you missed to load, then goes to the message.
Before, it also asked for that one message on its own, and when that answer came first the conversation could stay where it was instead of going to the message.

## Prompts

> [Debug panel's list of requests and a screenshot of a conversation, not kept] Why is the RPC count going up every time there's a message? Is that normal?

Claude: said it is, and that coming back to the conversation had read its messages twice; asked whether to look into that.

> Yes, look into the double load.

Claude: found the second read was for the one message in the tapped notification, asked for while the catch-up that had it was still out; offered to wait for the catch-up.

> Yes, make the change and put it on tests.
