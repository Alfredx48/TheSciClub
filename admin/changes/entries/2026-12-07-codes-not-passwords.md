---
title: Codes in place of passwords, and invite links go straight in
surface: Joining
type: change
---
Nobody types a password any more. Every way in is a code, by text or by email, or Google, Apple or a passkey.

**From an invite link.** Tapping Join the club on the first screen goes straight in, with no code and no form, because the link proves where it was sent. An emailed invite goes on to Before you join. A texted invitation now opens on the first screen too, which says who the invite is from, and goes on to How should we tell you about new messages.

**From a club link or QR code.** Join asks for a mobile number or an email, with no password. A number gets a texted code straight away, as before. An email goes on to Before you join and the questions, and the code emailed to it is typed on the last screen, so nobody waits for an email while joining.

**Welcome back.** The email box has no password and no Forgot password. Email me a code sends a code to the address, typed on Check your email. An address no account uses is told so. Numbers sign in by a texted code, as before.

**Request an invite.** The form takes a mobile number, an email, or both. An email or number that already belongs to a member sends no request: it gets a code, and typing it logs them in.

Members who used a password sign in with a code to their email from now on. Nothing in the database changes.

![An emailed invite: Join the club goes straight to Before you join](shots/2026-12-07-codes-email-invite-straight-to-before-you-join.jpg)

![A texted invitation opens on the first screen](shots/2026-12-07-codes-text-invite-first-screen.jpg)

![A texted invitation: Join the club goes straight to How should we tell you](shots/2026-12-07-codes-text-invite-straight-to-how-should-we-tell-you.jpg)

![Join from a club link: an email and no password](shots/2026-12-07-codes-club-link-join-with-email-no-password.jpg)

![The emailed code is the last screen of joining](shots/2026-12-07-codes-club-link-email-code-last-screen.jpg)

![Welcome back: an email and no password](shots/2026-12-07-codes-log-in-email-only.jpg)

![Welcome back: the emailed code](shots/2026-12-07-codes-log-in-email-code.jpg)

![Request an invite takes a number](shots/2026-12-07-codes-request-with-number-box.jpg)

![A member who asks for an invite gets a code](shots/2026-12-07-codes-member-asks-gets-a-code.jpg)

## Prompts

> One more detail, if someone requests an invite for an email address or phone number that is already in the club. Just let them log in with the code sent to them

> If a user comes from a link that was sent by either SMS or e-mail, we should not need any code verification as we know they came from that address (these links should BTW only be allowed to create one account). If a user comes in from a link sent to an e-mail address, we use that e-mail address for that account and go straight to the Before you join screen. If they came in through SMS, we use the new How should we tell you about new messages with the text box and e-mail collection. If a user comes in through a link or QR code, we have the Join the club screen with a phone number up top. If the user uses a phone number we confirm with a code and follow with the how should we tell you about new messages svcreen. If they choose to use an e-mail, we email them a code, but we first go through the remaining screens. We verify the emailed code as the last screen (that way the delay is not an issue). If a user comes in without an invite, we have the option to log in or request an invite.

> If a user taps a link from an e-mail, we know they received the e-mail and we know they are invited. When they click join the club we should go straight to the Before you join screen if it was an e-mail invite. If phone, then the how should we message you screen

> E-mail joiners from a club link or qr code should be given the option of using their number or e-mail. In both cases they would need to verify the code. We should use codes for both e-mail and phone, so no need for passwords

> Yes, build it
