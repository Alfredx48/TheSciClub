---
title: Home event-link cards share one read across the whole feed
surface: Home
type: improved
---
Event-link cards across Home's entire feed now share one `visible_events` read and one `event_rsvps` read instead of splitting between the first six cards and the deferred wave two frames later, and `/e/` short-link cards resolve their id and event row in that same single `visible_events` call rather than making a second round trip. Answering RSVP on a card updates any sibling card for the same event at once and reuses the viewer RSVP cache when already warm.
Before, event-link posts in Home's first six cards and its later cards flushed in separate batches, and `/e/` short links made a second `visible_events` call after resolving their id.

## Prompts

> What made the rpc count so high? At 5:42, 5:26, 5:09, 4:47

> I think both what about you? Answer don't do anything yet

> Prompt the other session to do with neon and check it's work until it's fixed
