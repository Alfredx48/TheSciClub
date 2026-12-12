---
title: No push, bell or unread dot for a conversation you are looking at
surface: Chat
type: improved
---
While a conversation is open on a member's screen, its app tells the club so every 30 seconds, and its new messages bring that member no push, no bell row and no unread dot. How far they have read goes with that same small request, so a busy conversation costs each phone about two writes a minute, whatever the number of messages. Leaving the conversation or the app says so at once; a phone that just stops is forgotten within 45 seconds.
Before, the club guessed who had a conversation open from their read mark, which every phone saved for every message. Once read marks were saved only every 10 seconds, the guess could miss, and somebody reading a conversation could get a push for a message on their screen.

## Prompts

> Chats seem to be incredibly inefficient. The chat tab slowed to a crawl yesterday when only four of us started hammering the chat at the same time. Why could that be?

Claude: said each message became about 30 database requests across the phones, on a small database, and offered fixes one to four and a bigger database as five.

> Why is typing signal in the database that makes no sense. It should just be thrown to Phone. If two or more users are online in a chat at the same time, why not send the read signal and skip the database for that as well. If these users are not together online, we could change the read every 10 seconds. I would also do one through four.

Claude: put typing and read marks phone to phone on tests, with read marks saved at most every 10 seconds.

> Can I use it also broadcast having read a message. So instead of updating the database, a simple message can be sent to the active chat participants that they have read the message. Would this be a good idea?
> Again, making sure to think about efficiency and load times
> Could you also detail why we have 30 RPCs per chat?
> Maybe we can also delay the notification dot. If people are actively in a chat session, we could delay the notification or not even send it.

Claude: said tests already sends read marks phone to phone, broke the 30 requests down, found that the 10-second saving could push somebody reading the conversation, and proposed a viewing mark that skips their push, bell row and dot.

> If we got rid of blocking, would that simplify things? Feels like an unnecessary feature. We can just ban bad actors.

Claude: advised keeping blocking (App Store and Google Play require it; it is not what makes chat slow).

> How many requests would we go to with these changes?

Claude: about 5 per message in a group of four, down from about 31, plus about two viewing writes a minute for each phone with the conversation open.

> What is the viewing mark?

Claude: explained it (a note that the conversation is open, renewed every 30 seconds, gone 45 seconds after the last) and asked whether to build it.

> Go ahead and build it and push these changes to staging
