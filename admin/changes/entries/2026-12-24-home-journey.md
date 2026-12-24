---
title: The member journey check recognizes Home cards and opens Chat without read receipts
surface: Admin
type: fix
---
The automatic check for Home now looks for cards in the feed below the posting box.
It could report a failure even when the cards appeared because it still looked for an old animation.
The check also asks for the test conversation without marking it read. Previously it blocked the whole request.

## Prompts

> Fix the outdated browser test and send your findings and update to Nightly Load Test thread.
