---
title: The iPhone app can turn notifications on again
surface: iPhone app
type: fix
for: The iPhone app can turn notifications on again: push_subscribe_app's variable `device` clashed with the column 20261123020000 added (42702), so every call failed and no iPhone saved a token after 2026-11-21; the variable is renamed (the owner, 2026-11-30)
---
Turning on notifications in the iPhone app works again, and the phone is saved so notifications reach it.
Before, it failed with an error for everyone since November 21, so no iPhone signed up for notifications.

## Prompts

> [a screenshot] why are notifications giving this error in the iOS app downloaded
