---
title: Background checks take turns
surface: Behind the scenes
type: improved
---
Email and text checks now work out the local time together for members in the same place. Their quiet hours and preferences stay the same.
Several checks used to run together. The busiest now take turns, and the nightly Wheelie count skips a count that History just finished.

## Prompts

> Start fix 2 of the plan: background job scheduling.
>
> Overall goal: at least double our sustainable concurrent member capacity on Supabase Free without increasing hosting costs or compromising reliability, while consistently maintaining sub-500 ms performance.
>
> Fix 2 goal: prevent scheduled work from interfering with members using the app.
>
> Targets:
> - Background processing time: reduce by 70%
> - Overlapping expensive scheduled jobs: 0
> - Member latency increase during scheduled jobs: under 10%
> - Unnecessary scheduled executions: 0
>
> Investigate Wheelie points, analytics, monitoring, notification processing and scheduled maintenance.
>
> Use the team as planned:
> - Codex: lead investigation, implementation, benchmarking and final decisions.
> - Neon: database performance, resource consumption and alternative architectures.
> - Claude Opus: architecture review, correctness, privacy and reliability.
> - Nightly load-test reviewer: independent sustained-load testing and validation before fix 2 is declared complete.
>
> Keep going until fix 2 reaches its targets or you consider it done.

> Can you give me TLDR of what has happened with fix 2 so far?

> For fix 2, don't call it done just because you think it is. Done means all four targets pass in 3 runs in a row and the load-test reviewer confirms it, or you show me why one can't be met. Count a job as expensive if it takes over 100 ms. Don't drop or delay anything members would notice. Stop and show me before pushing.

> Go ahead and keep working with Neon and Claude yearly until all four targets pass three times in a row.

> Go ahead and send me the private credential request again and keep working until all three runs pass.

> Use Antigravity’s Claude and GPT models as well before the usage runs out.

> Now run the same check on Supabase Free and show me the results before pushing.

> Go ahead with your 4 recommendations and work with Neon and Claude Yearly until all three runs pass on Supabase Free. Test straight on Free, and make sure the email checks have real work to do.
