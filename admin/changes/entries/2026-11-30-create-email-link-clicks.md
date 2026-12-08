---
title: Each Create email says whether the member clicked its link
surface: Admin
type: improved
ux: small
---
On a member's page, under each administrator's Create email, the card now says when the member clicked the link in that email, how many times, and whether it brought them back to the app or they had already used it in the three days before. If the link was opened without being signed in, it says so, since it is not known who opened it.
Before, the card noted only the first time the member opened the link, and nothing when they opened it signed out.

![Under each Create email, whether the member clicked the link in it](shots/2026-11-30-create-email-link-clicks.jpg)

## Prompts

> When someone clicks on the "create email" button on a peers profile, we should alert that user who clicked the button and when. So we do not have multiple people e-mailing the user the same day.. Maybe the button should change to confirm sent, let the admin confirm an e-mail was sent. Then grey out the button for 72 hours

> Can we also log if the user clicked the link in the e-mail to come back into the app?

> Have it presented with who created an e-mail
