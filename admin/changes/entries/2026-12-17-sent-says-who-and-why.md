---
title: Sent says who each notification went to, and why a push failed
surface: Admin
type: improved
ux: small
---
Each email and each push that did not arrive in Admin › Members › Sent now names the member it went to, linking to their profile, or says it went to someone who is not a member. A push that did not arrive says why in plain words, a group message's push names its group, and a phone that has not told the club its kind is still named by the service it is on (Android Play Store app, iPhone App Store app). Before, the list showed what was sent and the service's technical reason, but not to whom.

![Before: Admin › Members › Sent](shots/2026-12-17-sent-who-before.jpg)
![After: Admin › Members › Sent](shots/2026-12-17-sent-who-after.jpg)

## Prompts

> A lot of push notifications seem to be going through ?

Claude: explained that the list shows every email but only the pushes that did not arrive, and that the red rows are Android phones skipped because the server has no Android notification key yet.

> We should add details in admin so we can see details of who the notification is to and why it failed
