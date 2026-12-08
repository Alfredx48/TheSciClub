---
title: An invite-only event has Share at the top right, as other events do
surface: Events
type: improved
ux: small
---
Whoever may change an invite-only event now finds Share at the top right of its page, where every other event has it. A tap makes an invitation with a link of its own and opens the phone's share panel, as Share event did; the Who can see it card no longer has that button.
Before, an invite-only event had no Share at the top: inviting by text or any app was a Share event button down in the Who can see it card.

![Before: The event's top](shots/2026-12-08-invite-only-top-before.jpg)
![After: The event's top](shots/2026-12-08-share-invite-only-top.jpg)
![Before: Who can see it](shots/2026-12-07-invite-any-app-event.jpg)
![After: Who can see it](shots/2026-12-08-share-invite-only-card.jpg)
![Before: The share panel](shots/2026-12-07-share-event-panel.jpg)
![After: The share panel](shots/2026-12-08-share-invite-only-panel.jpg)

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

> Make it possible to accept without joining the club.

> Might be simpler to just have a share button on the top right of the invite only event. Just like we have it for other events
