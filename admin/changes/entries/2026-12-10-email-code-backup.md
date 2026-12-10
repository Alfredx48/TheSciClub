---
title: Sign-in emails carry a code as the link's backup, and the iPhone app's Welcome back matches the website
surface: Sign in
type: change
ux: medium
---
The sign-in email and the confirm-to-join email keep their **Tap to sign in** / **Tap to confirm** button, and under it now say **Or type this code where you asked to sign in:** (or **where you are joining:**) with the 6-digit code in large type. The long copy-this-link address is gone, and the safety line is full size and black.

**Check your email** (and **Confirm your email** when joining) now has a **Code from the email** box. The screen says to tap the email's button or type its 6-digit code, and that you go on as soon as it is in. Typing the code signs in, or confirms, at once, on any device: for when the link opens in the wrong app, or the email was read on another computer. The link works as before and moves the screen on by itself. The link and the code come from the same sign-in, last an hour, and whichever is used first is the one that counts.

The iPhone app no longer offers **Sign in via browser (no password)**. Its Welcome back is the website's: the mobile number, the email box with Email me a link, and More ways to sign in. On both, the line under the email box now reads "We email you a link and a code to sign in with." The emailed link already opens the app, and the code is the way in when it does not. A sign-in the browser already sent back to the app is still taken.

The app carries its own copy of these screens, so phones see the change with the next App Store build. Until then the shipped app keeps its browser button and has no code box, and nothing breaks.

The hosted Supabase projects keep their own copies of the two email templates (Authentication › Emails › Templates): they need the files in `supabase/templates/` pasted in.

![Before: Welcome back (iPhone app)](shots/2026-12-10-email-code-welcome-back-before.jpg)
![After: Welcome back (iPhone app)](shots/2026-12-10-email-code-welcome-back-after.jpg)
![Before: Check your email](shots/2026-12-10-email-code-check-email-before.jpg)
![After: Check your email](shots/2026-12-10-email-code-check-email-after.jpg)
![After: Check your email, keyboard up](shots/2026-12-10-email-code-check-email-keyboard-after.jpg)
![Before: Sign-in email](shots/2026-12-10-email-code-sign-in-email-before.jpg)
![After: Sign-in email](shots/2026-12-10-email-code-sign-in-email-after.jpg)
![Before: Confirm-to-join email](shots/2026-12-10-email-code-join-email-before.jpg)
![After: Confirm-to-join email](shots/2026-12-10-email-code-join-email-after.jpg)

## Prompts

> Can we have the iphone mimic web and just have the link that is sent to their e-mail open the iphone app? It would be simpler to have these screen look the same on both?

> On the welcome back screen where it says open a browser

> Could we have a backup, click the link or enter this code. Have a button that says sign in using this link or something, and have a code below it. If they have issues with the link thaen they can just enter the 6 digit code?

> Can you show me a screenshot of the e-mail sent?

> Is Tap to sign in more clear?

> Ok keep Tap to sign in and build it on tests
