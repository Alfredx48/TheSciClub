---
title: Welcome back checks for an account before it sends a code or link
surface: Sign in
type: change
---
Welcome back now asks first whether an account has the number or email. If one does, the code or link is sent as before. If none does, nothing is sent, and a screen of its own says so: **No account with this number** (or **email**), the number or address as typed with a nudge to check it for a typo, how else they may have joined (or to open an invite's link), and two buttons, **Try a different account** (back to Welcome back with the box emptied) and **Request an invite** (with the number or address carried over). It still counts in Admin › Errors.

Until now an unknown number was texted a code anyway, and only after typing it was the person told there was no account. That kept Welcome back from showing which numbers are members'; membership is not secret, so it now says so at once.

A number given on a profile before codes, which can still be claimed, counts as having an account, so those members still get their code. Join is not changed. If the check cannot be reached (an older database), the code or link is sent as before.

The database gets one new function (20261208170000).

![Before: told in a line under the box](shots/2026-12-08-no-account-number-after.jpg)

![After: a number](shots/2026-12-08-check-account-first-number.jpg)

![After: an email](shots/2026-12-08-check-account-first-email.jpg)

## Prompts

> Probably should change this screen instead of sending codes if a number is not in the system. First check if the number or email is in the system then send a code if it is or show a redirect screen explaining the number or email is not in the system with one button to try a different account and another to request an invite
