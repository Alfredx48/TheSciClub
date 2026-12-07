---
title: Database load no longer counts a moved call or a fallback as new load
surface: Admin
type: fix
---
A call taken out of one place and made again in another is counted as moved, a fallback that runs only while the database lacks a newer function is listed as "fallback only" at no load, and change-log entries are no longer read for calls.
Before, Me's five lookups, moved into the fallback of the one request that replaces them, showed as +961 requests a day for a change that cuts them, and the new call was placed in its entry.

## Prompts

> this is on staging but it's saying that it's added data base load is that true or are we measuring it incorrectly in the admin website

> Yes
