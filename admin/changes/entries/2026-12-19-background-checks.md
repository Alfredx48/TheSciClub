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

Claude: The first comparisons showed less background work, but the evidence was incomplete.

> Can you give me a TLDR of what’s happened with fix 2 so far?

Claude: I summarized the early results and the limits of the tests.

> For fix 2, don't call it done just because you think it is. Done means all four targets pass in 3 runs in a row and the load-test reviewer confirms it, or you show me why one can't be met. Count a job as expensive if it takes over 100 ms. Don't drop or delay anything members would notice. Stop and show me before pushing.

Claude: The reviewer found that the first checks missed two targets.

> Go ahead and keep working with Neon and Claude Yearly until all four targets pass three times in a row.

Claude: One comparison passed, and the next was interrupted.

> Go ahead and send me the private credential request again and keep working until all three runs pass.

Claude: The local comparisons had restarted.

> Use Antigravity’s Claude and GPT models as well before the usage runs out.

Claude: The reviewer confirmed three consecutive local passes.

> Now run the same check on Supabase Free and show me the results before pushing.

Claude: The first hosted check fell short, and I suggested four changes.

> Go ahead with your four recommendations and work with Neon and Claude Yearly until all three runs pass on Supabase Free. Test straight on Free, and make sure the email checks have real work to do.

Claude: I asked for a fresh disk balance before the next comparison.

> 99%.

> Are you still working?

Claude: I asked for a new dashboard reading after the comparison missed the target.

> It’s at 99%. If I open it in your internal browser, can you check it yourself?

Claude: I asked for the dashboard to be opened in the shared browser.

> Done.

Claude: I asked whether to test less frequent sampling for the admin query report.

> Test whichever you recommend.

> Do you still have the disk budget pulled up in the browser?

Claude: The dashboard still showed 99% available.

> If the disk IO balance is at 99%, why can’t we keep testing?

Claude: The planner counted cumulative traffic even when the dashboard balance recovered.

> Go ahead and update the planner and keep testing until we get three passes in a row.

Claude: The hourly trial reduced background work but made the admin report less detailed.

> Fix 2 is good enough, so stop chasing 70%. The goal was keeping scheduled jobs from slowing members down, and that's done. Change the bar to: zero expensive overlaps, member P95 stays under 150 ms during jobs, and no notifications lost or late. Report background savings, but don't fail a run for it.
> Keep admin query snapshots at every 15 minutes unless the 30-minute version saves a lot more. Tell me the difference and I'll pick.
> Do one clean Free run with these targets. If it passes, show me the results, then push to tests. The nightly load test can keep watching it from there.

Claude: I reported the results of the Free test and the push to tests.

> What did fix 2 improve? What should I look for?
