---
title: Posting a reply in a topic finishes faster
surface: Chat
type: improved
for: Plan post notifications on their own in notifications_record
---
When you post a reply in a topic, recording the bell notifications for everyone in that topic now runs on its own instead of planning every kind of notification in the app first.
Before, every reply waited while the database planned the full list of notification rules (likes, reactions, mentions, event reminders, grants, and profile reminders) on every write.

## Prompts

> start with pulling the top cpu consuming queries from pro with the live data on it so its realistic
