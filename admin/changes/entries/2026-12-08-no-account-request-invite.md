---
title: A number or email with no account offers Request an invite, and counts in Admin › Errors
surface: Sign in
type: change
---
When somebody signs in at Welcome back with a number no account uses, the screen says so, as before. Now a Request an invite button sits right under that line. It opens Request an invite with the number already filled in. The same happens for an email no account uses, with the address filled in. The small "No account? Request an invite" link steps aside while the button shows, so it is not offered twice.

Each time it happens it is counted in Admin › Errors, with the other errors members see, as "sign in: number" or "sign in: email". As with every error there, the number or address itself is not kept. A request sent from the button carries the number, so it reaches Admin › Invites.

Nothing in the database changes.

![Before: the error, with no way on](shots/2026-12-08-no-account-number-before.jpg)

![After: Request an invite under the error](shots/2026-12-08-no-account-number-after.jpg)

![After: Request an invite with the number filled in](shots/2026-12-08-no-account-request-invite.jpg)

## Prompts

> Let's also make sure we log an error and have it in admin when users try to log in with a phone number that is not in the system. Give the user the option to request an invite as well if their account is not found
