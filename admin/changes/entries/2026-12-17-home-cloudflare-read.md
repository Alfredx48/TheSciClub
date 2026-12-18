---
title: Home can load its first posts on the test site
surface: Home
type: fix
---
The site now passes the first Home request to the club and refuses redirects without sending sign-in details elsewhere.
Before, Cloudflare rejected a request setting before it could ask for the posts. The local tests had accepted that setting.

## Prompts

> Should we keep working chat architecture or move on to a different part of the app?

Claude: suggested working on Home next.

> Go ahead and start working on Home with Neon until we can consistently get below 500 ms.

> Continue where you left off.

> Are you using Neon to go back and forth with?

> Will database efficiencies increase app speed?

Claude: suggested improving database work, network requests and how the app uses posts already on the device.

> Go ahead and keep working with Neon on all three until we can consistently get below 500 ms. And make the app feel fast regardless of database conditions, while making the database efficient enough to support substantially more members before we need to upgrade hosting.

> Keep consulting Neon and Claude. Keep bouncing ideas off each other. It gets the best results.

> Have you pushed the latest findings to tests and then staging?

Claude: confirmed that the changes were still local.

> Go ahead and push it to tests and then staging. Keep working with Neon and Claude until everything passes.
