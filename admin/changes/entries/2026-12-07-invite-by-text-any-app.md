---
title: Share event on a private event opens the phone's share panel with an invitation
surface: Events
type: improved
ux: medium
---
On a private event, Share event makes an invitation and opens the phone's share panel with it, as sharing anything else does: "I created an event in The SCI Club and wanted to invite you" and a link of their own. The organizer picks the app and the person there and can change the words. The link shows them the event and lets them join the club with their own number or email, once, and an invite-only event then has them on its list. A share panel closed without sending keeps its invitation for the next tap.
Before, Invite by text asked for the person's name and mobile number first, the words were longer and fixed, and the invitation went only by Messages or by copying it.

![Before: Who can see it, on the event](shots/2026-12-07-invite-only-event-after.jpg)
![After: Who can see it, on the event](shots/2026-12-07-invite-any-app-event.jpg)
![Before: Invite by text, filled in](shots/2026-12-07-invite-only-text-form.jpg)
![Before: Invite by text, ready to send](shots/2026-12-07-invite-only-text-made.jpg)
![After: Share event, the phone's share panel](shots/2026-12-07-share-event-panel.jpg)
![Before: The page the texted link opens](shots/2026-12-07-invite-only-texted-page.jpg)
![After: The page the link opens](shots/2026-12-07-invite-any-app-page.jpg)

## Prompts

> If I am creating an invite only event, do not require that any guests are specified. Allow the organizer to invite themselves, which is not possible today. Also create a link to send an SMS message. Can be someone outside the club.

Claude: asked whether the text's link should be a personal one that shows the event and fills in their number on Join, or the event's own link.

> Personal link

> Can you have it do a contact lookup on the phone?

Claude: asked whether to use the iPhone app's own contact picker, which needs a new App Store build, or the browser's, which Safari has turned off.

> Let's just have a button to create a text to someone through any app.

> Just create the text or message, I can modify it. Just say I created an event in TheSCiClub and wanted to invite you.

Claude: asked whether to keep asking for their number, which lets Join fill it in, or make the link in one tap with no form.

> No form, one tap

> Should be the same as sharing something. Open up the share panel. Call this button share event
