---
title: Event pages and the main app file no longer pull in unrelated editors, QR codes, or directory code
surface: Behind the scenes
type: improved
for: Untangle shared helpers and lazy-load secondary sheets on Home and EventDetail
---
Small shared helpers (member avatar initials/gradients, organization search, and pending event registration checks) now live in lightweight modules instead of pulling the full Peers card, Peers filters, Organization editor, and Event audience API into the main app file and Event pages.
On Event pages, the Share sheet, invite-only lists, short-link QR code, and audience/invitee sheets now load only when opened or shown, and the first-visit tips overlay loads only when a member still has tips to see.

## Prompts

> start with pulling the top cpu consuming queries from pro with the live data on it so its realistic
