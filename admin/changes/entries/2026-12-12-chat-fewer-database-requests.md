---
title: Chat asks the database far less: typing and read marks go phone to phone, read marks are saved every 10 seconds, and a name still loading is no longer "Deleted member"
surface: Chat
type: fix
ux: small
---
In a conversation, who is typing and how far each person has read now go straight from phone to phone. The database is told how far someone has read once when they open the conversation, then at most every 10 seconds, and as they leave it. A read mark's live update now carries its time, so the other phones no longer re-read the conversation's whole member list. A name still loading shows a blank, pulsing face and a bar where the name goes, and a row on the Chat list shows the words alone until the name comes.
Before, every "typing" went through the database, every message was marked read in the database by every phone, and every mark made each phone re-read the member list: in a group of four, about 30 requests for each message, which slowed Chat to a crawl when four people wrote at once. A name that had not loaded read "Deleted member".

![Before: a group conversation, a name still loading](shots/2026-12-12-chat-name-loading-before.jpg)
![After: a group conversation, a name still loading](shots/2026-12-12-chat-name-loading-after.jpg)
![Before: Chat, a name still loading](shots/2026-12-12-chat-list-name-loading-before.jpg)
![After: Chat, a name still loading](shots/2026-12-12-chat-list-name-loading-after.jpg)

## Prompts

> Chats seem to be incredibly inefficient. The chat tab slowed to a crawl yesterday when only four of us started hammering the chat at the same time. Why could that be?

Claude: said each message became about 30 database requests across the phones (typing through the database, every phone marking every message read, every mark re-reading the member list), on a small database, offered fixes one to four (read marks carrying their time, fewer read writes, cheaper typing, "…" for a name still loading) and a bigger database as five.

> Why is typing signal in the database that makes no sense. It should just be thrown to Phone. If two or more users are online in a chat at the same time, why not send the read signal and skip the database for that as well. If these users are not together online, we could change the read every 10 seconds. I would also do one through four.
