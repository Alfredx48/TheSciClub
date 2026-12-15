---
title: Supabase's request logs are copied once an hour
surface: Admin
type: change
---
The job that copies Supabase's request logs into the club's database for Admin › Stats now runs once an hour instead of every half hour, and the test project no longer copies its logs at all. Every read of Supabase's logs counts against the organization's Log Query allowance, and each read scans far more than the minutes it asks for: the club had used 530 GB of a 100 GB allowance this period.
App speed's last hour and the server-errors alert now see requests up to an hour late; the alert looks at the last 70 minutes instead of 40, so no copied request is skipped. Each run already started where the last one ended (the change of 2026-12-13).

## Prompts

> Do we make sure to download the logs once and save them instead of re-downloading each time? We are overr our logs quota

Claude: explained that the admin pages read only the saved copy, and that the copy re-read about 10 minutes each run.

> [A picture of Supabase's Log Ingestion usage: 1.22 GB of 1 GB.] This is the logs chart in supabase,

> Log query is also over quota, [A picture of Supabase's Log Query usage: 529.74 GB of 100 GB, with one day near 208 GB on Dec 10.]

Claude: proposed stopping the copy on the test project and copying live once an hour without overlap.

> Both fixes
