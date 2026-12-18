---
title: Fewer badge updates during busy group chats
surface: Notifications
type: improved
ux: small
---
A burst of replies in a group can keep adding to the same unread notification. The app can now skip repeated badge signals while the dot is already lit. First alerts and push decisions still happen when a message is saved.

Two optional database settings start off. They allow large groups to limit live broadcasts to recently active members and combine repeat notification updates for people who are away and have no push subscription.

A busy conversation also stays at the newest message as older rows move off screen. Previously the browser could leave the latest messages below the screen.

The photos show the same conversation at rest in a phone-sized browser. The keyboard-up view uses a shortened viewport. The intermittent scroll issue showed up under load.

![Before: Group chat, keyboard down](shots/2026-12-18-group-chat-before-down.jpg)
![After: Group chat, keyboard down](shots/2026-12-18-group-chat-after-down.jpg)
![Before: Group chat, keyboard up](shots/2026-12-18-group-chat-before-up.jpg)
![After: Group chat, keyboard up](shots/2026-12-18-group-chat-after-up.jpg)

## Prompts

> Can you check what’s causing the 1.2 GB of recovery writes and how we can reduce it?

> The nightly load test is done.

> Go ahead and work with Neon and Claude on all four until we consistently get below 500 ms.

> Go ahead and work with Neon and Claude on moving notification processing outside the message-save transaction.

> Go ahead and fix the remaining issues with Neon and Claude then push to tests and staging.
