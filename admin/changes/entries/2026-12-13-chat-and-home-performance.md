---
title: Faster group chat and Home reads
surface: Chat
type: improved
ux: small
---
Opening a conversation now fetches its details directly. When several messages arrive together, the app groups the updates and lets sends go ahead of badge refreshes. Home and rooms reuse shared counts and ranking data. The database still checks access and blocks for each reader.

After 15 seconds without confirmation, the message box becomes available again. Check the conversation before trying again because the message may have arrived. The app keeps uploaded photos while delivery is uncertain. Some counts can refresh later, especially room statistics, which can take about a minute. On a weak connection, Home can keep the last cards visible with a warning while a refresh waits.

The four-person group test passed. A database timeout interrupted a send during mixed use with ten browsers. Both builds hit the safety stop with fifteen. Apply the accompanying database migrations before releasing the app. The stored totals add work on writes and use extra database space.
