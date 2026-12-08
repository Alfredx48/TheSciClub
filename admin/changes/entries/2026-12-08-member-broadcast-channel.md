---
title: The tab bar hears badges and new notifications on one private channel
surface: Behind the scenes
type: improved
for: Replace AppNav postgres_changes subscriptions with a private member:<id> Broadcast channel
---
Every signed-in screen now listens on one private channel just for your account instead of holding two database-change subscriptions open.
Before, having the app open anywhere kept two table-change subscriptions running at all times, which accounted for most of the database's background work.

## Prompts

> start with pulling the top cpu consuming queries from pro with the live data on it so its realistic
