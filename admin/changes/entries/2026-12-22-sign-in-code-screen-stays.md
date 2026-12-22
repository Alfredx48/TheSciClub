---
title: The screen for your sign-in code is still there when you come back from your email
surface: Joining
type: fix
ux: small
---
After Email me a link on Welcome back, leaving for your email and coming back keeps you on Check your email, which now says when the email was sent. Asking again for the same address opens that screen too, and sends nothing; Resend email there, after a minute, is the way to another.
Before, a new version of the app reloaded the page as you left it and put you back on Welcome back with nowhere to type the code, and asking again said "Too many emails asked for."

![Before: Check your email](shots/2026-12-22-check-email-before.jpg)
![After: Check your email](shots/2026-12-22-check-email-after.jpg)
![Before: Asking again within a minute](shots/2026-12-22-asked-again-before.jpg)
![After: Asking again within a minute](shots/2026-12-22-asked-again-after.jpg)

## Prompts

> I just tried to login to the test site. I put in my email address, went to my email tab to get the code, when I went back to the site to enter it it was back on the enter e-mail screen and I got an error when I tried to enter it

Claude: found that a new version reloads the page as it is left, and that the code screen was not kept.

> If anything, it should open the page where a link can be entered. You should not send multiple emails. It shoudl say email sent at time and let the user enter the code, instead of throwing an error

> There could be a timed thing to resend the code maybe after a minute
