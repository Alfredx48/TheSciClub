---
title: The robot member checks the live app every hour
surface: Admin
type: improved
---
The club's own database starts the check every hour, a failure is tried again three minutes later before anybody is told, and checks that stop coming for three hours send a push too.
Before, it was set for every half hour, but GitHub skipped most of those: it ran three to six times a day, and one that had stopped told nobody.

## Prompts

> Yes, look into turning on the live member journey check

Claude: found it was never set up for live, that its failures reach nobody, and that it seldom runs; proposed a push, a run after each release, and a robot member on live.

> For the failure alarm you also have the [a robot member's] account, but you can message just me, not all the admins.

Claude: made the alert go to one administrator, and said it would run about every half hour.

> What would the cost for this type of alarm be?

Claude: nothing extra; but GitHub skips most of the half-hourly runs, so a problem could go unnoticed for hours.

> Would it make the app slower or cause any extra server requests or latency?

Claude: not slower; every half hour would add about 44% more requests, so proposed every hour, with a second try a few minutes after a failure.

> Yes, build the hourly check and put it on tests.
