---
title: Cloudflare stats, beside Stats
surface: Admin
type: new
ux: large
---
A new area, Cloudflare stats, shows app speed, page speed, crashes and errors, and app versions from the club's own log, laid out like Stats so the two can be compared, and what each page asks the server for.
Before, these came only from the database: a copy of Supabase's logs and one visit in three. A crash's releases were also written in another time zone than the rest.

![Before: App speed](shots/2026-12-21-cloudflare-stats-before.jpg)
![After: App speed](shots/2026-12-21-cloudflare-stats-app-speed.jpg)
![After: Page speed](shots/2026-12-21-cloudflare-stats-page-speed.jpg)
![After: Pages & requests](shots/2026-12-21-cloudflare-stats-pages.jpg)
![After: Pages & requests, on a phone](shots/2026-12-21-cloudflare-stats-pages-phone.jpg)
![After: Crashes & errors](shots/2026-12-21-cloudflare-stats-errors.jpg)
![After: App versions](shots/2026-12-21-cloudflare-stats-versions.jpg)
![After: App versions, on a phone](shots/2026-12-21-cloudflare-stats-versions-phone.jpg)

## Prompts

> We are already almost over our log query quota on Supabase, . Why is that?

> can you summarize the doc we created for new logs in a one pager, [a link]

> I think for our speed logs we want to monitor speed as well as crashes or errors

> and yes update the full doc with error and crash reports

> Why would we read the supabase log every minute? Why not stream requests and responses as they come in outside supabase?

> How are we getting to 240GB? I only want to log things as they happen to a file. Dump it as requests come in. How many RPCs are we seeing per hour on average? These should be small text files for each RPC. How is this adding up to 240GB?

Claude: said the files are tiny; the large number is what Supabase counts as scanned when its logs are searched.

> Can we target 10GB/month at most? How are we generating gigs of log data?

> what is 675000 files per month? We should have one file a day maybe

> No dump each request into one log per day on Azure or cloudflare

> How many RPCs total do we get per day on average?

> Does Supabase have a basic log of all RPCs?

> Can we just copy this log to Azure and keep it in file form for a year or however long we want? Why are we copying this file into the DB?

> Can we also just send a ping in the app when the page is rendered. Then we could just look at the server logs and times of the RPCs to tell how long things took to render? We just need estimates, I do not care about ms accuracy

> How much data is in an average RPC?

> When ignoring the data payload such as pictures or text of the post.

> We also shoud dfefitniely store browser details and other parts of the header. How hard would it be to simply dump all supabase log entries to a file on cloudflare?

> Can you give me an example of some entries we would keep. Yes, let's try to respect privacy. I am mainly interested in what RPCs are sent and how long it takes to respond.

> Can we tell what version of the app they had in this request

> What parts of admin/stats would we lose if all we had was this data?

> Can we take a step back and try to figure out a solution that reduces our logs usage from >10GB/day to <10MB / day. Figure out what we need to send to cloudflare and dramatically reduce our logs usage on Supabase

Claude: said to stop reading Supabase's logs at all, and have the app report its own timings straight to Cloudflare.

> what are we reading the logs for hourly? Which dashboards does this read drive?

> so we read the entire history 170MB every hour?

> There is a bullet that says, Use [Log Drains](https://supabase.com/docs/guides/platform/manage-your-usage/log-drains) for anything continuous. [the rest of the pasted bullet, not kept]

> Oh so the app would send the same RPC to cloudflare and to Supabase?

Claude: said no: the request still goes only to Supabase, and the app sends Cloudflare a short note on how long it took.

> Oh ok, so the app could also see what the actual user sees? What is this 1 in 3 visits? This is sent to supabase, but could be sent to cloudflare?

> Ok can we take another stab at our logging doc with this. I want to also log the version number of our app (ios, web, PWA etc as well) as long as what page the user is loading, which RPCs were sent, and what were the timings of those RPCs and the content they rendered for the user

> Can we also send errors and crashes to cloudflare? Whenever a user sees a red message, for example what they saw on iOS when they tried to attach photos with the bug we used to have

> How would we be updating the privacy policy?

Claude: drafted a paragraph on error reports for What we collect, and said the policy promises that speed data is deleted after 30 days.

> We can start with 90 days so that we do not have to update the policy. We are not storing anything new here right?

> I think 30 days is fine. We can keep aggregated data longer.

> stage it and lets's make this update. I think we can stop the supabase admin logs after a few days. Can we add a new "Cloudflare stats" section on admin with all the stats we are now getting from cloudflare? Have it mimic what we have in stats so we can compare
