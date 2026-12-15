---
title: Home brings its opening-post numbers in home_feed and Me reads its summary in one request
surface: Home
type: improved
replaces: my_invited_by, my_invite_permissions, my_organizations, i_am_partner, i_can_connect
---
Home's opening posts now arrive with their vote scores, reader votes, view counts, like counts and reaction counts inside `home_feed`, so opening Home no longer follows `home_feed` with four extra per-post metadata requests; liker and reactor names load on demand only when a member opens those sheets, and seen posts still bump view counts locally by +1. Me now reads who invited the member, invite permissions, represented organizations, partner status and connect permission in a single `my_me_summary` request instead of five separate RPCs.
Before, every Home open followed `home_feed` with separate calls to `chat_post_scores`, `chat_post_likes`, `chat_post_view_counts` and `chat_post_reactions` for all 40 opening posts, and opening Me fired `my_invited_by`, `my_invite_permissions`, `my_organizations`, `i_am_partner` and `i_can_connect` individually.

## Prompts

> We want to really focus on making the app load faster more consistently since we growing more now
