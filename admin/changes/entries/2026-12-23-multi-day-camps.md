---
title: Multi-day camps in Events, with a filter of their own
surface: Events
type: new
ux: medium
---
The nightly import brings 36 multi-day camps into Events. Filter events has a Multi-day camps button that shows them whenever and wherever they are, and an event that lasts several days stays in the list until its last day.
Before, the list showed only the next 30 days within 50 miles, where there is hardly ever a camp, and a camp left the list on its second day.

![Before: Filter events](shots/2026-12-23-camps-filter-before.jpg)
![After: Filter events](shots/2026-12-23-camps-filter-after.jpg)

## Prompts

> [An organization] also organizes a bunch of cool camps and events. We should highlight those on their page. [link] probably create event pages for them, although I wonder if it should be an event or call it something else. We may need to modify our events to accomodate multi day events. COuld be a cool categoryu to filter by..

> Actually we already accomodate multi day events

> We should add them

> Ok very cool. Can you also go through the different adaptive programs and find multi day camps so we can create events in the SCI club for them

Claude: found 68 camps, listed the 36 that members can sign up for, and asked whether to put them on the test site first.

> Let's put them in the wiki and also add them to the live DB. These are useful events. We should also add an option to filter to multi-day camps

> I also thought we found 68 multi-day camps?

Claude: all 68 are on the wiki, 36 are for the club, and a database change and a release would bring them in.

> Why is ading the camps going to impact any code? That should be a database change? The new filter can indeed go on staging

> and test

Claude: made the camps a separate database script.

> Actually, we can just batch them in the nightly event import that is fine.
