---
title: The robot member no longer reports a working app as broken
surface: Admin
type: fix
---
When the server refuses a sign-in for being only a moment old, the robot now lets the app renew it, as it does for a member, and its record says which part of Home it was waiting for.
Before, the robot blocked that renewal, so it could stop at Home and send a push while the app was fine.

## Prompts

> The alarm robot isn’t working properly. It’s saying it’s not getting past Home, but the app is fine.
