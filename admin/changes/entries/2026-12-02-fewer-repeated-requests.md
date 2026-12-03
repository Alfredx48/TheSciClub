---
title: Two requests the app repeated for nothing are made once
surface: Behind the scenes
type: fix
---
Somebody still filling in the joining form no longer sends a request on every keystroke: the "used the club today" note is for members, and a "not yet" now stands for a minute. A group's Important messages are read once when both of their live feeds ask at the same moment.
Before, the joining form sent about a thousand of those requests in a week, most within three seconds of the last, and a group's Important messages were read three times when the conversation opened and twice on every return to it.

## Prompts

> Go ahead an implement the recommendations made. 2-4 and whatever else you think is logical..
