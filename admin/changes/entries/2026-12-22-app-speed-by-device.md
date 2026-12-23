---
title: App speed by device and app version
surface: Admin
type: improved
ux: small
---
App speed can be narrowed to one kind of device, and in Cloudflare stats also to one app, such as the iPhone App Store app, and to one version of it. The chart titles say what is chosen.
Before, both App speed pages showed every device and version together.

![Before: Cloudflare stats, App speed](shots/2026-12-22-app-speed-by-device-before.jpg)
![After: Cloudflare stats, App speed](shots/2026-12-22-app-speed-by-device-after.jpg)
![Before: Cloudflare stats, App speed, on a phone](shots/2026-12-22-app-speed-by-device-phone-before.jpg)
![After: Cloudflare stats, App speed, on a phone](shots/2026-12-22-app-speed-by-device-phone-after.jpg)
![Before: Stats, App speed](shots/2026-12-22-app-speed-by-device-stats-before.jpg)
![After: Stats, App speed](shots/2026-12-22-app-speed-by-device-stats-after.jpg)

## Prompts

> stage it and lets's make this update. I think we can stop the supabase admin logs after a few days. Can we add a new "Cloudflare stats" section on admin with all the stats we are now getting from cloudflare? Have it mimic what we have in stats so we can compare

> I am seeing stats on cloudflare on admin

> Can you compare cloudflare stats to our regular stats. How much are we missing. Did Alfred push the ios build as well?

Claude: said Cloudflare stats misses about a third of the app's requests, mostly the iPhone App Store app's, which sends nothing until its next build.

> Ok can we add a selector on the app speed page to select by device and maybe app version
