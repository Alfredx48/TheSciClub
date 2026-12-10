---
title: Background jobs run less often, and less is logged
surface: Behind the scenes
type: improved
---
Notification emails and the is-the-app-up check now run every 15 minutes, one visit in ten is timed, and browsers' preflight requests are no longer logged. An email can take up to 25 minutes to go, and an app-down alert about 30.
Before, both jobs ran every 5 minutes, one visit in three was timed, and about one logged request in five was a preflight.

## Prompts

> Put the rest of the changes from perf b3 on pro, the measure speed after.

> if the rest of perf 3b changes on pro look good add them to tests
