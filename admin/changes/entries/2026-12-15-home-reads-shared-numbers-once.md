---
title: Home reads less data for posts and event cards
surface: Home
type: improved
---
Home now gets your RSVP with an event card. After you vote or react, it refreshes the view count for that post and keeps the new count on screen. Previously it could read counts for the entire feed and still show the old number.

The database also uses the same visibility checks to read a post's scores, reactions and views together. Home still chooses posts and replies for each member.

## Prompts

> Begin the investigation and test it until you are confident to put it on staging, use opus 5.5 agents where you want to save on tokens while still being the lead engineer and getting the best possible optimizations from this
