# Bugs

What Admin › Bugs shows (admin/bugs.tsx, the owner, 2026-12-04): the bugs members met, what
brought each one in, and how we will catch the next one like it. One file for each bug,
`<the day it was found>-<a-few-words>.md`:

```
---
title: What members saw, in a few plain words
status: open | fixed, not released | fixed
surface: Home, Peers, Chat, Events, Me, Joining, Notifications, Admin, iPhone app or Other
found: 2026-11-28
affects: which apps and versions members met it in
introduced:
  - the first line of each commit that brought it, whole
fixed:
  - the first line of each commit that fixed it, whole
---
## What members saw
## Why it happened
## Where the fix is
## How we will catch the next one

- Done: …
- To do: …
```

`introduced` and `fixed` link to those changes on Admin › Change log by their first lines, as
the change log names them. "fixed, not released" is fixed in the code but not yet where members
are, such as an iPhone build that is not on the App Store yet.

**The repository is public**, as for the change log: no member's name, words or details.
