---
title: Cut redundant map, link-card, room, RSVP, and realtime work across tabs
surface: Home
type: improved
---
Moving between Peers, Chat, Events, and Me makes fewer redundant requests and opens fewer live channels: Peers' list view no longer fetches map data until Map view or distance filters/sorting need it, map data is read by scope and kept fresh for 10 minutes (invalidated right away when a member changes their city or map setting), shared-post cards in a thread no longer re-read on every plain message, event link cards batch short-link, event, and RSVP lookups across cards in one tick with a shared cache, chat rooms and viewer RSVPs share a 2-minute cache, `useHome` reuses the shared own-row read, Events no longer refetches going events already in the date-range read, InstallNudge shares the tab bar's notifications channel, Chat subscribes to room channels only while rooms are on screen, Me refreshes staff status on open and return instead of keeping a live channel open, and brief window blurs under 15 seconds no longer trigger full page-return refetches.
Before, opening Peers list view fetched all four map RPCs, every event link card fired three separate queries, every new plain message in a thread re-read shared post cards, and brief window focus flickers refetched across open channels.

## Prompts

> We want to really focus on making the app load faster more consistently since we growing more now
