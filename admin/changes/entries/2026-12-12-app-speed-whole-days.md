---
title: App speed's 7 and 30 days end with yesterday
surface: Admin
type: improved
ux: small
---
In Stats › App speed, **7 days** and **30 days** now show whole days only and end with yesterday (Pacific time). Before, the last point was today, a day still filling, so page loads and active users always seemed to drop at the end. **Last hour** and **48 hours** still show today.

Each day comes from the numbers saved when it ended or, for a day not saved yet, from the request logs. A day the logs only partly cover, and that was never saved, has no point rather than a short one.

Live needs migration `20261215000000_app_speed_days_end_yesterday.sql`.

![Before: App speed, 7 days](shots/2026-12-12-app-speed-whole-days-before-7d.jpg)
![After: App speed, 7 days](shots/2026-12-12-app-speed-whole-days-after-7d.jpg)
![Before: App speed, 30 days](shots/2026-12-12-app-speed-whole-days-before-30d.jpg)
![After: App speed, 30 days](shots/2026-12-12-app-speed-whole-days-after-30d.jpg)

## Prompts

> On admin app speed if the user is looking at seven day or 30 day, ignore the current day, which is not complete and can skew the stats
