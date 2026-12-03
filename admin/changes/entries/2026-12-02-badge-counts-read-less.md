---
title: The red dots are counted from a member's newest notifications
surface: Behind the scenes
type: improved
---
The count behind the Chat dot, the bell, the dot on Me and the app icon now reads a member's newest 300 notifications, and nothing at all when none is unseen. The numbers are the same.
Before, every count read all of the member's last 30 days of notifications; in the slowest five minutes of 2 December it was the largest single share of the database's time, about a second a count.

## Prompts

> Do we currently log all the requests and how long it takes to fill them? If so, could you analyze them and see what the bottleneck is?

> Go ahead an implement the recommendations made. 2-4 and whatever else you think is logical..

> Why does it have to re-read all notifications? Why not simply have a table with a flag for if a badge should be on or not. Why re-compute each time?
