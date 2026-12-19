---
title: A post's photo no longer goes missing in the store app
surface: Home
type: fix
ux: small
---
The store app now shows a photo as soon as it has downloaded, on Home, Peers, Chat and Events, instead of first waiting for the phone to finish saving its copy. If the phone's own storage does not answer, the photo is downloaded instead.
Before, a photo could download and still be left out of its post until you closed the app and opened it again.

![Before: Home](shots/2026-12-19-post-photos-before.jpg)
![After: Home](shots/2026-12-19-post-photos-after.jpg)

## Prompts

> Most of the peer images aren't loading on the Peers tab. They will load after clicking the profile.

Claude: found the photos had downloaded but were not drawn, and put a fix on tests.

> After I swiped away the app and opened it again, they loaded.

Claude: said it goes wrong only the first time after the photos download, and offered new builds with the fix.

> Yes, build iOS 1.9.1 and Android build 9.

> The photos loaded on the TestFlight build.

Claude: made iOS 1.9.2 and Android build 10 for the stores, with the organizations' logos fixed too.

> The logos look right on 1.9.2. Stage the fix.

> On the app this image didn't load. The screenshot with the image is on the PWA. When I closed out the app and opened it, the image appeared.
