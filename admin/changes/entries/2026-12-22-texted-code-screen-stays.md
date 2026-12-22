---
title: The screen for a texted code is still there when you come back from your texts
surface: Joining
type: fix
ux: small
---
After Text me a code, on Welcome back or Join, leaving for your texts and coming back keeps you on Check your texts, which now says when the text was sent. Asking again for the same number opens that screen too, and texts nothing; Text it again there, after a minute, is the way to another.
Before, a new version of the app reloaded the page as you left it and put you back where you typed your number, and asking again said "Too many codes asked for."

![Before: Check your texts](shots/2026-12-22-check-texts-before.jpg)
![After: Check your texts](shots/2026-12-22-check-texts-after.jpg)
![Before: Asking for another text within a minute](shots/2026-12-22-text-again-before.jpg)
![After: Asking for another text within a minute](shots/2026-12-22-text-again-after.jpg)

## Prompts

This does for texts what 2026-12-22-sign-in-code-screen-stays did for emails, whose prompts were:

> I just tried to login to the test site. I put in my email address, went to my email tab to get the code, when I went back to the site to enter it it was back on the enter e-mail screen and I got an error when I tried to enter it

Claude: found that a new version reloads the page as it is left, and that the code screen was not kept.

> If anything, it should open the page where a link can be entered. You should not send multiple emails. It shoudl say email sent at time and let the user enter the code, instead of throwing an error

> There could be a timed thing to resend the code maybe after a minute

Claude: put the email fix on the test site, said texted codes have the same problem, and asked whether to fix them the same way.

> Yes, fix texted codes the same way
