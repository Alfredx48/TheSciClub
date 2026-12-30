---
title: Choose whether to share test site activity
surface: Joining
type: new
ux: large
---
The test site asks before counting visits and actions in PostHog. Signing in brings a separate choice for that account. Approved testers can also choose masked recording on selected screens and stop it at any time.
Previously, the test site counted broad page visits without offering these controls.

![Before: Welcome (sample data)](shots/2026-12-30-test-analytics-welcome-before.jpg)

![After: Welcome (sample data)](shots/2026-12-30-test-analytics-welcome-after.jpg)

![Before: Sign in keyboard down (sample data)](shots/2026-12-30-test-analytics-sign-in-keyboard-down-before.jpg)

![After: Sign in keyboard down (sample data)](shots/2026-12-30-test-analytics-sign-in-keyboard-down-after.jpg)

![Before: Sign in keyboard up (sample data)](shots/2026-12-30-test-analytics-sign-in-keyboard-up-before.jpg)

![After: Sign in keyboard up (sample data)](shots/2026-12-30-test-analytics-sign-in-keyboard-up-after.jpg)

![After: Sign in allowed (sample data)](shots/2026-12-30-test-analytics-sign-in-allowed-after.jpg)

![Before: Join keyboard down (sample data)](shots/2026-12-30-test-analytics-join-keyboard-down-before.jpg)

![After: Join keyboard down (sample data)](shots/2026-12-30-test-analytics-join-keyboard-down-after.jpg)

![Before: Join keyboard up (sample data)](shots/2026-12-30-test-analytics-join-keyboard-up-before.jpg)

![After: Join keyboard up (sample data)](shots/2026-12-30-test-analytics-join-keyboard-up-after.jpg)

![Before: Home (sample data)](shots/2026-12-30-test-analytics-home-before.jpg)

![After: Home (sample data)](shots/2026-12-30-test-analytics-home-after.jpg)

![After: Home recording (sample data)](shots/2026-12-30-test-analytics-home-recording-after.jpg)

![Before: Home question (sample data)](shots/2026-12-30-test-analytics-home-question-before.jpg)

![After: Home question (sample data)](shots/2026-12-30-test-analytics-home-question-after.jpg)

![Before: Home shortcut (sample data)](shots/2026-12-30-test-analytics-home-shortcut-before.jpg)

![After: Home shortcut (sample data)](shots/2026-12-30-test-analytics-home-shortcut-control-after.jpg)

![After: Home shortcut variant (sample data)](shots/2026-12-30-test-analytics-home-shortcut-variant-after.jpg)

![Before: Home back to top (sample data)](shots/2026-12-30-test-analytics-home-back-to-top-before.jpg)

![After: Home back to top (sample data)](shots/2026-12-30-test-analytics-home-back-to-top-after.jpg)

![Before: Events recording (sample data)](shots/2026-12-30-test-analytics-events-recording-before.jpg)

![After: Events recording (sample data)](shots/2026-12-30-test-analytics-events-recording-after.jpg)

![Before: Settings (sample data)](shots/2026-12-30-test-analytics-settings-before.jpg)

![After: Settings (sample data)](shots/2026-12-30-test-analytics-settings-after.jpg)

![After: Settings recording on (sample data)](shots/2026-12-30-test-analytics-settings-playback-on-after.jpg)

## Prompts

> I want to add PostHog analytics.

> Why don’t we add session replay?

> What are the next steps?

> Is there an official PostHog iOS app?

> I added it, I used the test site is it able to tell which pages I went to where I stopped etc.

> Can we recreate the admin website with PostHog, as well as add a heatmap.

> We have paused [internal usage details] and have been using Cloudflare but I want more detail so I went through PostHog.

> Can you review what we paused in Supabase and see what we can replace with PostHog?

> [name removed] paused it.

> I want the best analytics we can get. Set up as much of PostHog as we can on the free plan, so I can see its full power next to what we already have and decide which I like more.
> Work as a team of three throughout: you (Astra 6.3), Neon and Opus 5.6. Each suggest a plan separately, then agree on one. Split the building between you in separate worktrees, and you combine it. After each part, the two who didn't build it review and test it. All three must approve the same final version. If Neon or Opus can't run, tell me instead of replacing them.
> Start with a full list. Go through PostHog's current docs and list every feature, what it would show us, and whether it's free. Build everything useful, and give me a reason for anything you skip. Don't stop at a basic version.
> Include at least:
> Visits: live activity, traffic sources, devices, app versions, page order, time on page, scroll depth and where people leave.
> Members: daily, weekly and monthly active members, new, returning and lost members, retention, and groups such as new or very active members. Use a scrambled ID that works across devices and can't be traced back to someone from inside PostHog.
> Actions: automatic click tracking plus clearly named events for every main feature, including events, RSVPs, chat, peers, profiles, posts, search, notifications and invites.
> Funnels: signup, onboarding, RSVP, first message, and coming back after a first visit.
> Session recordings: linked to funnels and errors, so I can watch what went wrong.
> Problems: errors with readable code locations, page speed, slow screens and failed actions.
> Tools: surveys, feature flags and A/B tests, with one working example of each on tests.
> Alerts: unusual drops, error spikes and a weekly summary.
> Heatmaps are a main feature, so set them up fully:
> Show where people click, how far they scroll, where their mouse moves on desktop, rage clicks and dead clicks.
> Cover Home, Events, event pages, Peers, signup, onboarding and every other main screen that isn't sensitive.
> Keep phone and desktop separate, since the layouts differ. Group similar pages together, so all event pages make one heatmap.
> Make sure I can open them over the real page in PostHog. Fix the browser security setting that currently blocks the viewer without loosening it more than needed, and tell me what changed.
> Test each one with real clicks on the test site, then send me screenshots and a direct link to each heatmap.
> Cover the website and the iPhone and Android apps where possible, including heatmaps. Tell me what needs a new app release, and what the closest option is for anything that doesn't work in the apps.
> Dashboards in PostHog: Build Overview, Growth, Engagement, Events, Chat, Retention, and Errors and Speed. Make them easy to read on my phone, with a plain-language description on every chart. Label any made-up test data clearly and keep it out of the real numbers.
> Keep everything else running. Don't pause, remove or reduce any Cloudflare or Supabase tracking, and leave the log collection [name removed] paused off. PostHog must not add any Supabase reads or writes, so don't connect it to our database.
> Privacy: Never send names, emails, message contents, health information, anything typed, or private links. Mask all text and images in recordings, and keep chat, health and other sensitive screens out of recordings and heatmaps. For chat, only count actions like "message sent". Record only testers who agree. Check the data PostHog actually receives to prove all this.
> Limits: No card or paid features. Estimate monthly use for each feature and set limits so we don't run out. Pages should stay within 10% or 50 ms of today's speed, whichever is larger, and the site must work normally if PostHog is blocked or down.
> Push to tests when all three of you approve. Then give me a tour of PostHog: what each part shows, where to find it, and what to try on the test site to see it work. Don't release to the live site until I say so. Before I decide, tell me what members would need to be told or agree to, including privacy policy and App Store changes.
> Once it's live, compare it with our current tools for two weeks: accuracy, what each shows that the other can't, ease of use on my phone, speed and free-plan usage. Then each of you give your own recommendation before agreeing on one.

> Before building the dashboards, connect PostHog's official MCP server through T3 Code so you, Neon and Opus can all use it. Check PostHog's current docs for the setup. Limit it to The SCI Club's PostHog project and only the permissions you need. If you need me to sign in or create a key, open the sign-in page or a private field for me, and never ask me to paste a key in chat. Don't delete anything in PostHog or change billing or account settings without asking me. Skip PostHog's "MCP analytics" feature, since we're tracking a website and not an MCP server.

> The app is invite-only, so make sure tracking works on the signed-in pages as well as the login and signup pages. For heatmaps, use PostHog's toolbar in a browser where I'm already signed in, or another safe method. Don't weaken the login, create a public way in, or give PostHog a member account. Test this on a signed-in page and show me it works.

> [Pasted request to download public signing keys.]
> Allow the one-time public key download.

> If Neon runs out of usage again continue with it.

> There are [account details removed] as well if one runs out of usage again continue.

> [Personal details removed] but I don’t think Neon will be back for 4 days. Try to use it, if it doesn’t let you move on with just Opus 5.6.

> [Pasted consent question removed.]
> Allow test analytics and masked replay.
