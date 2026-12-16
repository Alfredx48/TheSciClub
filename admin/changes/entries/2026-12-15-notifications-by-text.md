---
title: Members who joined by phone get their notifications by text
surface: Notifications
type: new
---
A member the club cannot email who said yes to texts when they joined now gets by text what other members get by email: a message or mention right away when no phone of theirs can be notified, and the morning roundup of replies and messages still unread, at the same times and with the same daily limit. A text tells only notifications with something new in the last three days, so the first ones do not bring up weeks-old messages. Each text says who and where with a short link, five letters and digits kept 30 days, so most fit in one text: thesciclub.com/t/ and the code for a member who uses the website or a store app newer than this, and thesciclub.com/notifications?t= and the code for anyone else, since a store app from before this knows only that page and opens their notifications; newer ones and the website go straight to what the text was about, never the words, and ends "Reply STOP to stop"; a member who replies STOP gets no more.
Before, notification emails needed an email address, so a member who joined with only a phone number heard nothing but push, and nothing at all with notifications off.

## Prompts

> I replied to a question for [a member] yesterday and she never received an email. I think it is because she just signed up with her phone number. Could we send notifications over text in these cases?

Claude: found that the club asks people who join by phone whether it may text them, but sends no notification texts yet, and asked to look at the member's account on the live database.

> Yes look up her account

Claude: found no email address on it, a yes to texts, and the reply waiting in her notifications; asked whether texts could be sent yet.

> [An answer about the club's texting setup.]

> Can you send me an example sms that [the member] would get?

Claude: could not send one yet; showed the text she would get, about 220 characters with the whole address, so billed as two, and offered a short link.

> Can we shorten the link dramatically? Maybe have texts go to thesciclub.com/t/XXXXX I imagine with three alphanumeric digits, we will have millions of possibilities.

Claude: three letters and digits give about 47,000 codes; five give tens of millions, so five.

> Stage both. Is there a sequencing we need to think about? Maybe release the short links first and then the notifications using them?

Claude: both go in one release, with texting switched on last; asked whether to limit the first texts to recent notifications.

> My concern is we send a text notification and the user has an old version of the ioS app and the link is not interpreted

Claude: confirmed that the App Store app carries its own pages, so an older one shows "Page not found" for /t/; texts now link to the notifications page every version has, with the code on it.

Claude: asked again whether to limit the texts to notifications from the last three days.

> Yes limit to last 3 days

> [A word on the club's texting setup.] Can we pre-empt this change by adding a /n page which is just short for /notification. We can push this now and it will save a lot of characters on links

Claude: a new page reaches the App Store app only with a new App Store build, and /t/ is already shorter; offered to send /t/ links to members whose apps already know them.

> Yes that sounds good.
