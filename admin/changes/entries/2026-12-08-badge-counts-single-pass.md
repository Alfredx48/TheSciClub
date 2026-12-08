---
title: Unread dots and the notification bell are counted in one pass
surface: Behind the scenes
type: improved
for: Speed up chat_unread_count, my_unseen_counts, and my_unseen_notification_kinds
---
Checking the Chat dot, the Me dot, and the notification bell now reads each member's newest notifications once, skips looking up chat messages and posts when they are not needed, and checks only newer messages in each conversation instead of scanning every conversation's history.
Before, every badge refresh scanned the history of all of your conversations and made two full passes over your recent notifications.

## Prompts

> start with pulling the top cpu consuming queries from pro with the live data on it so its realistic
