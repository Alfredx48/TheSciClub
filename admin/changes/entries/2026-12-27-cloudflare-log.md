---
title: Cloudflare stats keep late errors and count requests across midnight
surface: Admin
type: fix
---
Requests and taps count on the Pacific day they happened. The app keeps up to 20 error reports for another opening and removes acknowledged reports. The log filters phone numbers and URL parameters, limits incoming errors by receipt time and keeps watching for server failures when page storage fills. Only answered requests count toward the server failure percentage.

Before, a page opened yesterday could lose today's activity from the totals, a temporary refusal could lose an error report and unanswered requests could hide an outage. The Supabase log copy stays paused.

## Prompts

> Go ahead and put Fix 4 on tests and start Fix 5.

> What do you recommend we do about the 91 MB and increased log scanning?

> We stopped the logging and there have been changes since we last worked, so get up to speed. Read any thread or info you need. Read only.

> Go ahead with your recommendations and work with Neon and Opus 5.6 on the revised Fix 5.
