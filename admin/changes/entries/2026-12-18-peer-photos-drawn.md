---
title: Peers' photos no longer stay blank in the store app
surface: Peers
type: fix
ux: small
---
A photo the phone already keeps is now drawn at once, and if the kept copy will not draw, the card shows the one from the club instead. Organizations' logos on their badges do the same.
Before, in the new iPhone test build, most cards on Peers stayed without their photo until you opened the member's profile.

![Before: Peers](shots/2026-12-18-peer-photos-before.jpg)
![After: Peers](shots/2026-12-18-peer-photos-after.jpg)

## Prompts

> Most of the peer images aren't loading on the Peers tab. They will load after clicking the profile.

Claude: found the photos had downloaded but were not drawn, and put a fix on tests.

> After I swiped away the app and opened it again, they loaded.

Claude: said it goes wrong only the first time after the photos download, and offered new builds with the fix.

> Yes, build iOS 1.9.1 and Android build 9.
