---
title: Joining confirms the email by a link, with Resend email and Change email
surface: Join
type: change
---
The last screen of joining no longer asks for a code. It is **Confirm your email**: "We emailed a link to …. Tap its confirm button, on any device, to finish joining. This screen moves on once you confirm." It has **Resend email** (after a minute's wait) and **Change email**, and nothing to type. Under Join's email box the line now reads "We email you a link to confirm it. Nothing to type."

This is for people let in by an invite link at another address, or by an event's code. Somebody joining with the address that was itself invited confirms before the account is made, as before. Their email now leads with **Tap to confirm**, and their screen is the same Confirm your email.

**Change email** is offered only here. An address that was itself the invite never reaches this screen. The new address must not be blocked or another account's, and gets its own link. The old one stops working.

The email has **Tap to confirm**, its fallback link, and then **This was not me** for whoever owns the address. Both open a page that asks for one tap. This is on purpose: some mail services open every link in an email, and that must decide nothing.

- **Tap to confirm** → "Confirm my email" → **Your email is confirmed**. The joiner's screen moves on by itself, on whatever device it is.
- **This was not me** → **We will not use this address**. The link stops working, and no more emails go to that address for that account. A line goes to Admin › Errors ("join: the owner of a new member's email tapped This was not me", with the account's @username). The joiner's screen changes to "Whoever reads … said this was not them. Check it for a typo, and type your own email." Only another address moves them on.

The same link is now used on Me's **Confirm your email** card, for anyone who left the last screen without confirming.

App versions from before this still ask for a code, and still get one.

The database gets a migration (20261208160000): the link lasts an hour, and only its salted hash is kept, as the code's was. The prove-email function sends it.

![Before: the last screen asked for a code](shots/2026-12-07-codes-club-link-email-code-last-screen.jpg)

![Before: the line under Join's email box](shots/2026-12-08-join-email-link-fine-print-before.jpg)

![After](shots/2026-12-08-join-email-link-fine-print-after.jpg)

![The last screen now](shots/2026-12-08-join-email-link-last-screen.jpg)

![Change email](shots/2026-12-08-join-email-link-change.jpg)

![The email](shots/2026-12-08-join-email-link-the-email.jpg)

![Tap to confirm opens this](shots/2026-12-08-join-email-link-confirm-page.jpg)

![Confirmed](shots/2026-12-08-join-email-link-confirmed.jpg)

![This was not me opens this](shots/2026-12-08-join-email-not-me-ask.jpg)

![Tapped](shots/2026-12-08-join-email-not-me-done.jpg)

![What the joiner sees then](shots/2026-12-08-join-email-not-me-joiner.jpg)

![Before: Me's card asked for a code](shots/2026-12-08-me-confirm-email-before.jpg)

![After](shots/2026-12-08-me-confirm-email-after.jpg)

![Sent](shots/2026-12-08-me-confirm-email-sent.jpg)

## Prompts

> For e-mail it should be e-mail me a link. With e-mails let's use links. It is easier than copying and pasting a code. So instead of the last screen being a code, have it be a blocking message in the app, verify e-mail by clicking link in e-mail. With a resend e-mail button or change e-mail button

On Change email, the owner chose: offer it only to people not let in by their address. On This was not me: stop the link and ask for another email, "plus notify admins of the issue".
