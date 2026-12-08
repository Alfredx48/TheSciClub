---
title: Crashes say when a phone kept part of the app as the start page
surface: Admin
type: improved
ux: small
---
When a part of the app fails to load, the app checks whether the phone kept it as the site's start page, and Admin › Crashes says so in plain words, naming the files.
Before, the app reloaded without a word, and if that did not help the crash read "a newer release had replaced it", which reopening was said to fix but did not.

## Prompts

Claude: reported that the test site’s pages would not load until the bad copies of the app’s files that Cloudflare had saved were cleared.

> Fix the Cloudflare cache problem so it can't happen again

> Is this change for tests or the live site too?

> So what is the consequence of not doing this?

> are we logging how often this happens? If not, can we make this a clear crash report?

> Please have more descriptive crash reports, so we know where they came from.
