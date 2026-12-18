---
title: Sent says who each notification went to, and why a push failed
surface: Admin
type: improved
ux: small
---
Admin › Members › Sent now lists every push, not only those that did not arrive, and each email and push names the member it was for, linking to their profile, or says it went to someone who is not a member. A notification sent to a whole group is one row, with how many arrived and why the rest did not, that opens to list each member; failed rows have a red edge, and the list can be cut to what did not arrive, pushes or emails. A push that did not arrive says why in plain words, a group message's push names its group, and a phone that has not told the club its kind is still named by the service it is on (Android Play Store app, iPhone App Store app). Before, the list held every email but only the pushes that failed, with the service's technical reason and not to whom.

![Before: Admin › Members › Sent](shots/2026-12-17-sent-who-before.jpg)
![After: Admin › Members › Sent](shots/2026-12-17-sent-who-after.jpg)
![After: Admin › Members › Sent, a group message opened](shots/2026-12-17-sent-who-after-open.jpg)

## Prompts

> A lot of push notifications seem to be going through ?

Claude: explained that the list shows every email but only the pushes that did not arrive, and that the red rows are Android phones skipped because the server has no Android notification key yet.

> We should add details in admin so we can see details of who the notification is to and why it failed

Claude: built the names and reasons, and asked whether to make it live.

> Can we show the member to which we sent a notification to when we list them individually?

Claude: said the change does that once live, and offered to list the pushes that arrived too, which the list left out.

> Yes, let's show every push

Claude: listed every push, each with its member.

> Can we group group messages into one expandable row maybe?
