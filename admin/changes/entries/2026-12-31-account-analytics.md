---
title: Choose once whether to share activity on the test site
surface: Joining
type: improved
ux: large
---
When joining, you can check an optional box before you continue. Leave it blank to decline. Existing members get one choice on Home, Events or Peers. You can change your answer in Me → Settings.
The test site remembers your answer across devices. Previously it asked before and after sign-in and saved your choice in each browser. A previous browser choice does not give permission for the whole account. Masked recording still needs separate permission for each session.

![Before: Welcome](shots/2026-12-31-account-analytics-welcome-before.jpg)

![After: Welcome](shots/2026-12-31-account-analytics-welcome-after.jpg)

![Before: Before you join](shots/2026-12-31-account-analytics-signup-before.jpg)

![After: Before you join](shots/2026-12-31-account-analytics-signup-after.jpg)

![Before: Home](shots/2026-12-31-account-analytics-member-before.jpg)

![After: Home](shots/2026-12-31-account-analytics-member-after.jpg)

![Before: Settings](shots/2026-12-31-account-analytics-settings-before.jpg)

![After: Settings](shots/2026-12-31-account-analytics-settings-after.jpg)

![Before: Privacy Policy](shots/2026-12-31-account-analytics-privacy-before.jpg)

![After: Privacy Policy](shots/2026-12-31-account-analytics-privacy-after.jpg)

## Prompts

> I want to work on the privacy disclosure. Do we need to have the way you set it up? It asks on so many screens. Can we just have it in Terms and Privacy and when they agree to it they agree to everything?

> How do other website that use PostHog do it?

> Can we have it checked by default and let them uncheck it if they want?

> How could we get the current members on the app to consent for our comparison with Cloudflare on live?

> Can we save their decision across devices without adding any more Supabase reads or writes?

> For the popup can we make it more simple like the opt-in for signing up?

> Go ahead and implement it with [model] and push to tests, don’t push to main yet. Also implement Cloudflare consent across multiple devices, show me a screenshot of what each of the signup consent would look like and what the popup for members would look like.
