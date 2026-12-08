---
title: The keyboard no longer covers what you're typing in a pop-up sheet or full screen
surface: Other
type: fix
ux: large
---
In the app, every pop-up sheet and full screen held to the screen (Report, the event's visibility and invitees, Introduce, the QR page, the full map and others) now ends at the top of the keyboard, and the box you're typing in scrolls into view with its Send button. On an iPad, a panel in the middle moves up into the space above the keyboard. A check in the tests, and a new browser check, `pnpm check:keyboard`, keep it that way.
Before, only the app's main screens made room for the keyboard: a sheet or full screen on top of them stayed where it was, and the keyboard could cover the box and its button.

![Before: Report on a phone, typing, the keyboard up](shots/2026-12-04-keyboard-sheets-before.jpg)
![After](shots/2026-12-04-keyboard-sheets-after.jpg)
![Before: Share on an iPad, typing, the keyboard up](shots/2026-12-04-keyboard-ipad-before.jpg)
![After](shots/2026-12-04-keyboard-ipad-after.jpg)

## Prompts

> When I try to share a event or imagine anything else in the app, there are two issues. One is finding individuals is very difficult with the long list of members we have, can we put the users that we have messaged in the past of Top and add a search box. When users are selected, the keyboard covers over the text box and I can't see what I'm typing.

> Why was this not caught? Are we missing issues because we have too few tests?

> If we add layout tests back, would these have been caught?

Claude: offered to fix the other eight sheets the same way, to add a browser check that tests all of them, or both.

> Yes, both

> Also do a through analysis to see if we have similar issues and add appropriate tests so we never have the keyboard popping up and covering the text box.
