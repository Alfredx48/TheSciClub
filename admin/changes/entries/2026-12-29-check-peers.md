---
title: Check permission before showing a profile again
surface: Peers
type: improved
---
Peers and member profiles wait for a fresh access check when you return. If the check fails or you are offline, the app keeps the previous details hidden. If a connection drops while you are writing a report, you can retry the access check without losing the draft.

## Prompts

> Work through the night on Fix 3, then Fix 6, then Fix 7. Don't wait for me between them. If something needs my decision, write it down, leave that part, and continue with the next thing.
> Fix 7, local-first: Use a new branch and worktree from the latest tests. First check what Home and Chat already keep on the device, and build on that. Make Events, Directory and previously visited screens open right away from saved data, then update in the background with fewer server requests. Never show one member's saved data to another. Clear it at sign-out, and remove anything a member can no longer see after a block, removal or permission change. Test slow connections, offline use and switching accounts. Finish one screen completely before starting the next.
> For all three:
> Keep privacy, blocking and permission rules exactly the same.
> Have [reviewers] review each fix before you call it finished.
> Test Fixes 6 and 7 locally only tonight, and list any hosted tests you recommend.
> Never run two load tests at once. [Hosted testing instructions removed.]
> Commit each fix locally on its own branch. Don't push or release anything.
> In the morning, give me a short summary in plain language: what's finished, before-and-after numbers, what didn't work, and what you need me to decide.

> Continue with the fixes. Leave Fix 3 off, keep its branch, and don't test it again. Next, get Fixes 6 and 7 ready together.
> 1. Combine them. Make a new branch and worktree from the latest tests, and bring in perf/query-memory and perf/local-screen-reads. Make sure the Directory database change still runs in the right order after anything newer on tests. Run the full test suite and the full local Supabase check you recommended.
> 2. Test on [the test project] with real bots. Compare today's tests version with the combined version, using the same load and safety limits for both. Have bots use Home, Chat, Events, Directory and profiles like real members, including going back to screens they've already opened. Measure server requests, database time, memory, screen load times and message delivery.
> It passes if:
> Nothing is lost, duplicated or miscounted.
> No one sees anything they shouldn't, including after a block, a permission change or switching accounts.
> Nothing is more than 10% or 50 ms slower, whichever is larger.
> Events and Directory make clearly fewer server requests.
> 3. Find the member limit. If it passes, slowly add active members to each version until it reaches a safety limit. Tell me how many each one handles comfortably and what runs out first.
> One full comparison and one member limit test per version is enough. If a test setup problem ruins a run, fix it and repeat that run once. If the result is still unclear, say so and stop.
> Rules: Have the [load-test reviewer] approve the plan and check the raw results. Have [reviewers] review the combined code. If either hits its usage limit, wait for the reset instead of replacing it. Never run two load tests at once. [Hosting limits and log instructions omitted.]
> If it passes and the reviewers agree, push it to tests. Don't release it to the live site until I say so. If it doesn't pass, keep it local.
> When you're done, give me a short summary in plain language with before-and-after numbers, the member limit, and the one thing you'd fix next based on what ran out first. Don't start that fix yet.

Claude: Should both fixes go in before the comparison?

> Yes, fix both together before the [test project] comparison. What’s important is [that it] keeps working at the problem.

Claude: Should the Directory query and the Peers privacy fix go to tests separately?

> Yes, split them and put both on tests.
