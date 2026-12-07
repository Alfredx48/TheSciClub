---
title: Clicks on every club email, and what each click led to
surface: Admin
type: new
ux: medium
---
Every email the club sends now counts clicks on its links, guests' included, and Admin › Sent shows by kind how many were clicked and how many led, within 24 hours, to joining, activity, turning notifications on or a tap on the install nudge. A member's page shows the same for each email they were sent.
Before, only invite links were tracked, and nothing said whether an email made anybody do anything.

![After](shots/2026-12-03-email-clicks.jpg)

## Prompts

> Can we track if people click the links in the e-mails on admin? Do we currently provide information if the user opened and also if they clicked a link inside the e-mail?

> Could tracking opens increase our chance as being flagged as spam or promotional / forums? If so, let's remove the invisible picture and not track opens

> Can we track clicks on all the e-mails? Also if that click resulted in, activity, turning notifications on, or clicking the nudge to install the app

> BTW can we extract this information from our logs, or are we sending more RPCs, which could in turn slow down the app?

Claude: said the request logs cannot tell which email led to which visit, and asked how long after a click to count and whether to count guests.

> yes build it, 24 hours, count guests
