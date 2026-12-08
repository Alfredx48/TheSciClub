---
title: Somebody invited by text or a shared link can say Going, Maybe or Can't go without joining the club
surface: Events
type: improved
ux: medium
---
The page an invitation by text or Share event opens has Going, Maybe and Can't go, as an emailed invite's page has. Going or Maybe asks only for their name (and an email if they want word of changes; a number texted with a name needs nothing) and puts them on the organizer's guest list; Can't go takes them off it. Joining the club is still offered, and they can come back by the same link to change their answer.
Before, the page offered only "Accept invite and join the club": the only way to answer was to join.

![Before: The page the link opens](shots/2026-12-07-invite-any-app-page.jpg)
![After: The page the link opens](shots/2026-12-07-accept-without-joining-page.jpg)
![After: Maybe, asking for a name](shots/2026-12-07-accept-without-joining-form.jpg)
![After: Maybe, asking for a name, keyboard up](shots/2026-12-07-accept-without-joining-form-kb.jpg)
![After: Going, saved](shots/2026-12-07-accept-without-joining-saved.jpg)
![After: Can't go, saved](shots/2026-12-07-accept-without-joining-cant-go.jpg)
![After: The organizer's guest list](shots/2026-12-07-accept-without-joining-guest-list.jpg)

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
