---
title: The email that adds an address has Tap to confirm and This was not me
surface: Me
type: change
---
An account with no email adds one in the Email card under Me → Account. That sends an email with two buttons:

- **Tap to confirm** adds the address, as the link did before.
- **This was not me** is for whoever owns the address when somebody else typed it. It opens a page that asks once more ("Was this not you?") with one button, and says what to do instead if it was a mis-tap. Tapped, the waiting address is cancelled: the account keeps the email it had, or none, and the confirm button in that email stops working.

The page needs that tap on purpose. Some mail services open every link in an email to check it, and that must not cancel anything.

The same email goes when an account changes an address it already has, and it has the same two buttons. There is no code to type: the card says "We sent an email to …. Tap its confirm button to finish", with Send the link again and Use a different address.

The database gets one function, decline_email_change, which only clears a waiting address that matches the email's own link.

![The card while the address waits](shots/2026-12-08-me-add-email-link.jpg)

![The email: Tap to confirm, or This was not me](shots/2026-12-08-email-not-me-the-email.jpg)

![This was not me asks once more](shots/2026-12-08-email-not-me-ask.jpg)

![Tapped: the address was not added](shots/2026-12-08-email-not-me-done.jpg)

## Prompts

> Yeah we do not need to have the code for adding an a-mail. The email should have a button, "tap to confirm" or "This was not me", we need an option in case somebody is trying to use someone elses e-mail
