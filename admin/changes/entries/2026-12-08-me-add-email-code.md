---
title: An email added under Me → Account is confirmed with a code
surface: Me
type: change
---
An account with no email adds one in the Email card under Me → Account. Before, it then had to open a link in the email. Now the email carries a six-digit code, and the card says so and asks for it: type it, and the address is added at once. The full code confirms it without pressing a button. Send a new code and Use a different address stay.

The email reads "Someone asked to add … to a SCI Club account", shows the code in large type, and keeps the link below it for anybody who would rather tap. Changing an address the account already has works as before, with the code now in that email too.

The hosted email template needs the new text before the code arrives. Until then the email still carries the link, and the link still works.

Nothing in the database changes.

![Before: a waiting address only offered the link again](shots/2026-12-08-me-add-email-before-link.jpg)

![After: the card asks for the emailed code](shots/2026-12-08-me-add-email-code.jpg)

![After: the code typed, the address is added](shots/2026-12-08-me-add-email-confirmed.jpg)

![After: the email, with the code first](shots/2026-12-08-me-add-email-the-email.jpg)

## Prompts

> When a user adds an e-mail to an account, let's verify it with a code.
