---
title: The server error alert works again, from the club's own log
surface: Admin
type: fix
---
Administrators get a push when at least 10 requests, and over 5% of them, failed on the server within an hour. It now comes from what the app reports to the club's log at Cloudflare, usually within minutes of phones sending it, and uses none of Supabase's log limit.
Before, it read a copy of Supabase's logs made every 8 hours. That copy was paused on December 22 for what it used of the limit, and the alert silently stopped with it. The pause is now in the code and in the instructions too.

## Prompts

> What is fix 5 ?

Claude: explained that it checks and repairs the club's copy of Supabase's request logs.

> I believe we stopped logs for now because it was eating up our log query usage 4gb a day still even after moving to every 8hours

Claude: found no note of that in the code, and advised holding fix 5.

> It  wasn’t me who did it was anatol

Claude: found that the app's own log at Cloudflare replaces the copy, and listed what to ask anatol: what is paused, whether for good, and what still depends on it.

> Can you check for me he had his Claude do it and he isn’t busy so I can’t ask him

Claude: found the copy paused on live since December 22 and the server error alert off with it, and offered to rebuild the alert from the Cloudflare log and to record the pause.

> Yes, rebuild the error alert and record the pause
