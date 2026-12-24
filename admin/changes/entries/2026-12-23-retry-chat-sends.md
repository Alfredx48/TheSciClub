---
title: Chat can retry a message when the server is busy
surface: Chat
type: improved
---
If the server is busy or a reply gets lost, Chat tries again automatically. It uses the same send ID so a saved message appears once. Chat can now take up to 40 seconds to confirm delivery, up from 15 seconds. If it still can’t confirm, check the conversation before sending again.

## Prompts

> Start Fix 4: connection management. Keep Fix 3 pending. First, limit Fix 3's repeated admin alerts, rerun its tests and commit it locally. Then start Fix 4 on its own branch.
> Overall goal: at least double our sustainable concurrent member capacity on Supabase Free without increasing hosting costs or compromising reliability, while consistently maintaining sub-500 ms performance.
> Fix 4 goal: find the connection setup that supports the most active members, and stop slow requests or background jobs from holding up everyone else. Start with what was using both connections during the Free1 slowdowns.
> Team:
> Codex: lead, implementation, benchmarking and final decisions.
> Neon: database performance, connection and memory use, alternatives.
> Claude Opus 5.6: architecture, correctness, privacy and reliability.
> Nightly load-test reviewer: independent testing and sign-off.
> Have Neon and Opus investigate separately before comparing findings, then review the final changes.
> Must pass:
> Supports more active members than now under the same load, without hitting the memory safety stop.
> Page load and message delivery P95 are no more than 10% or 50 ms slower, whichever is larger.
> When all connections are busy, the app recovers by itself with no lost or duplicated messages.
> No features lost or privacy checks weakened.
> Test locally first. Save the remaining Free1 attempt for Fix 3. Stop if Disk IO Balance drops below 50%, or if a target still fails after two real attempts.
> Send me your findings, plan and where you want to run hosted tests, then wait for my approval before changing anything for Fix 4. Done means one clean before-and-after comparison on Free, all tests passing and the nightly reviewer's sign-off. Don't push or release.

Claude: Proposed testing locally first, then using a separate Free project.

> Go ahead with your plan and use Free2 after local testing passes. Don’t push or release.

Claude: Should a safety stop on the unchanged version count toward the two-attempt limit?

> Can you explain this to me more so I can make a better decision?

Claude: Option 1 counts failures on the changed version. Either version stops for safety.

> Go ahead with option 1 and send me the private credential request again.

Claude: I need a fresh disk balance before running the comparison.

> Open the browser for me to log in so you can check when you want.

Claude: Should a missed live delivery during a confirmed disconnect count toward the two-attempt limit?

> Whichever you recommend.

> Done. We can use Free 1 as well if needed.

> Finish the current local comparison and commit Fix 4 locally. I'm treating Fix 4 as a reliability fix, so it no longer has to prove higher capacity. Replace the multi-night Free2 plan with one short before-and-after check that fits in one night's budget and shows nothing got slower, lost or duplicated. If the local comparison passes and the nightly reviewer agrees with the short plan, run it on Free2 without waiting for me. Don't run it at the same time as another load test, and stop if Disk IO Balance drops below 50%. Save Free1 for Fix 3. Also tell me what makes opening a chat take about 900 ms, and how much of that is the test setup. Don't push or release. Send me the results when you're done.
