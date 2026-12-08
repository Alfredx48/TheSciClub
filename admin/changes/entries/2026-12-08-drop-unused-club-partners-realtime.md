---
title: Stop publishing unused partner-table changes to live channels
surface: Behind the scenes
type: improved
for: Drop unused club_partners from supabase_realtime
---
Removed the partner table from the live-updates publication because nothing in the app listens to it anymore.
Before, the database still tracked partner-table writes for live channels even though no screen subscribed to them.

## Prompts

> start with pulling the top cpu consuming queries from pro with the live data on it so its realistic
