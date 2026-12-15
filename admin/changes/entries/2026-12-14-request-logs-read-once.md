---
title: Supabase's request logs are read once an hour, and each log only once
surface: Admin
type: change
---
The job that copies Supabase's request logs into the club's database for Admin › Stats now runs once an hour instead of every half hour. It remembers how far it got and starts there next time, so no log is read twice. Before, each run re-read the last 40 minutes, so a third of every half hour's logs was read twice.
Every read of Supabase's logs counts against the organization's Log Query allowance, and these reads scan much more than the minutes they ask for: the club had used 530 GB of a 100 GB allowance this period. This roughly halves those reads, and the test project no longer copies its logs at all.
App speed's last hour and the server-errors alert now see requests up to an hour late. The alert looks at the last 70 minutes, not 40, so no copied request is skipped.
Live needs migration `20261214000000_request_logs_copied_hourly_without_overlap.sql` and the new `copy-request-logs` function, deployed together.

## Prompts

> Do we make sure to download the logs once and save them instead of re-downloading each time? We are overr our logs quota

Claude: explained that the app speed pages read only the saved copy, and that the copy overlaps 10 minutes each run.

> (A picture of Supabase's Log Ingestion usage: 1.22 GB of 1 GB.) This is the logs chart in supabase,

> Log query is also over quota, (A picture of Supabase's Log Query usage: 529.74 GB of 100 GB, with one day near 208 GB on Dec 10.)

Claude: proposed stopping the copy on the test project and copying live once an hour without overlap.

> Both fixes
