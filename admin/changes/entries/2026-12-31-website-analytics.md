---
title: Choose whether to share website activity
surface: Joining
type: improved
ux: small
---
When the club enables website analytics, you can choose whether to share visits and actions with PostHog. You can turn sharing off in Me under Settings.
Previously only the test site offered this choice. The website pilot starts switched off and the apps stay unchanged.

![Before, website analytics off](shots/2026-12-31-website-analytics-before.jpg)

![After, optional website analytics](shots/2026-12-31-website-analytics-after.jpg)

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

Claude: [Asked whether the test account could opt into analytics and masked recording.]

> Allow test analytics and masked replay.

Claude: [Asked whether to authorize just the test website for heatmaps.]

> Allow the test site only.

Claude: [Asked whether trial alerts should start.]

> Enable the three alerts and weekly email now.

> Is PostHog ready on tests?

> Stop Neon, he isn’t coming back anytime soon.

> Why is the heatmap only partial and what do we need to do to launch on main?

> Go ahead and finish everything on tests with Opus 5.6, don’t push to main yet.

> Pick up where you left off.

> I can sign in with a non-admin test account in T3.

> I’m signed in now.

> Yes, enable test analytics only.

> Do whichever is best for your tests. This is all fake data so it doesn’t matter.

> I’ll sign in and stop at “Before you join”.

> Do you want me to make a new account or sign into a new account?

> I’m at “Before you join” now.

> What else do we need to do before we can push to main?

> Go ahead and finish everything with Opus 5.6 and push to staging, don’t push to main yet. Also use the harness from the nightly load test and those bots to make sure that PostHog is accurate but having them use the app and see it via PostHog. Additionally, screen record how you use PostHog to view all the activity and show where you are clicking and which data is important and what we should look at.
