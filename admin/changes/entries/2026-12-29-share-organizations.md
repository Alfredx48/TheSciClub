---
title: Share organization memberships between screens
surface: Events
type: improved
ux: small
---
Events, Me and the map reuse your organizations and pending requests for up to 30 seconds as you move between screens. Tap the current tab again to check for changes. If a check fails, reopen the screen to try again.

When a membership check fails

![Before: Events](shots/2026-12-29-share-organizations-events-before.jpg)
![After: Events](shots/2026-12-29-share-organizations-events-after.jpg)
![Before: Me](shots/2026-12-29-share-organizations-me-before.jpg)
![After: Me](shots/2026-12-29-share-organizations-me-after.jpg)
![Before: Organization](shots/2026-12-29-share-organizations-org-before.jpg)
![After: Organization](shots/2026-12-29-share-organizations-org-after.jpg)
![Before: Map](shots/2026-12-29-share-organizations-rows-before.jpg)
![After: Map](shots/2026-12-29-share-organizations-rows-after.jpg)
![Before: Members-only event](shots/2026-12-29-share-organizations-outside-before.jpg)
![After: Members-only event](shots/2026-12-29-share-organizations-outside-after.jpg)
![Before: Profile picker](shots/2026-12-29-share-organizations-picker-before.jpg)
![After: Profile picker](shots/2026-12-29-share-organizations-picker-after.jpg)

## Prompts

> Reduce the repeat requests Events makes for organization follows and join requests.
> The problem: every visit to Events asks the server again which organizations I follow and which I've asked to join, along with the events themselves. The map, organization pages, event form, profile picker and Me page use the same code (useOrganizationFollows).
> First, measure tests. Count the requests for opening Events the first time, leaving and coming back, opening an organization and going back, and moving between Events, the map and Me. Show me which ones are real repeats.
> Then fix it: load this once and share it between all of those screens, instead of each one asking again. Choose the simplest approach. Don't add any new RPCs or server calls, and don't move the same work into a slower request.
> It must stay correct:
> Following, unfollowing, asking to join or taking back a request shows everywhere right away. If saving fails, it goes back everywhere.
> If a request is approved or declined, or something changes on another device, it updates at least as soon as it does today.
> Clear it when someone signs out, switches accounts or loses access. A late answer must never show up in another account.
> A failed load must not look like I follow nothing, and it should try again.
> Leave the privacy checks on Peers and profiles alone, and don't change how long event lists are kept or who can see an event.
> It passes if: returning to Events within the time you choose makes no repeat follow or join-request calls, the first visit makes no more requests than today, no other screen makes more, and nothing is more than 10% or 50 ms slower, whichever is larger. If the savings are too small to be worth the extra code, tell me and stop.
> Checks: use a new branch and worktree from the latest tests. Add tests for the rules above, then run the related tests, the full suite and pnpm check. Have [reviewers] review the final commit, and have the Nightly Load Test thread check the request counts. If a reviewer hits its limit, wait for the reset instead of replacing it. Test locally only, with no [hosted project] load test.
> If everything passes, push it to tests as one separate commit. Don't release it to staging or live. Then tell me in plain language the before-and-after request counts for each screen, what I can try on tests, and anything that got worse. Don't start another fix.

Claude: Today, reopening an organization or tapping Events checks the server immediately. Neither table sends change notices, so a shared cache can miss a change from another device during its lifetime. Which tradeoff do you want?

> Allow up to 30 seconds of reuse on navigation, refresh on reconnect and explicit refresh, keep access checks unchanged
