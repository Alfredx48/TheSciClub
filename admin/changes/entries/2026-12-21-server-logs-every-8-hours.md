---
title: The server's logs are copied every 8 hours
surface: Admin
type: improved
ux: small
---
Stats › App speed is brought up to date about midnight, 8 AM and 4 PM Pacific, and each copy is one search of Supabase's logs, so three a day. An alert about server errors names the hour they happened in, and can come up to 8 hours later; one about the app not answering still comes within minutes.
Before, the logs were searched every hour, each search counting against a monthly allowance, and the page said every 30 minutes.

![Before: App speed](shots/2026-12-21-cloudflare-stats-before.jpg)
![After: App speed](shots/2026-12-21-server-logs-every-8-hours-after.jpg)

## Prompts

> We are already almost over our log query quota on Supabase, . Why is that?

> Can we take a step back and try to figure out a solution that reduces our logs usage from >10GB/day to <10MB / day. Figure out what we need to send to cloudflare and dramatically reduce our logs usage on Supabase

> what are we reading the logs for hourly? Which dashboards does this read drive?

Claude: said the hourly read copies Supabase's request log into the club's database, for App speed and the server-error alert.

> so we read the entire history 170MB every hour?

> make the fix. I assume this can just go to live without impacting the main app?

> BTW the usage is still climbing today every hour I refresh. Up to 12GB just today,

> There are some best practices for querying logs here, https://supabase.com/docs/guides/platform/manage-your-usage/logs-query

> Are we following them?

> Can we also reduce the polling of supabase logs to once every 8 hours instead of hourly
