---
title: See when you can ask for another email link
surface: Me
type: improved
ux: small
---
When you add your first email under Me → Account, the resend button counts down for one minute after each send, even if you leave and come back.
Before, you could ask again immediately and get an error.

![Before: Email confirmation](shots/2026-12-29-resend-before.jpg)
![After: Email confirmation](shots/2026-12-29-resend-after.jpg)

## Prompts

> Can you look into this app feedback? [Screenshot omitted]

Claude: Found that the resend request could succeed without sending an email.

> Please fix the resend button.

> How should I test it?

Claude: Suggested waiting a minute before resending and checking what happens if you try sooner.

> Why not gray out the resend with a timer for when they could resend it?

Claude: Suggested a one-minute countdown that survives a refresh and restarts after each successful resend.

> Please do that.
