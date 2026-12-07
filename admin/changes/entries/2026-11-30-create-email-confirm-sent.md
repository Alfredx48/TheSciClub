---
title: Create email asks you to confirm it went, then waits 72 hours
surface: Admin
type: improved
ux: medium
---
On a member's page, after an administrator presses Create email, the button becomes Confirm sent. Once they press it, every administrator sees who sent the email and when, and Create email turns grey for 72 hours, saying when it works again, so a member gets no second email within three days. While another administrator has pressed Create email in the last 72 hours without confirming, the card says to check with them before sending. Not sent and Undo take back a press or a confirmation made by mistake; after Undo, Create email is no longer grey, unless another administrator confirmed sending one too.
Before, the card said who had pressed Create email, but not whether the email went, and nothing kept a second administrator from writing the same day.

![Create email, Confirm sent, then Sent](shots/2026-11-30-create-email-confirm-sent.jpg)

## Prompts

> When someone clicks on the "create email" button on a peers profile, we should alert that user who clicked the button and when. So we do not have multiple people e-mailing the user the same day.. Maybe the button should change to confirm sent, let the admin confirm an e-mail was sent. Then grey out the button for 72 hours

> If someone unconfirms it, then it should no longer be greyed
