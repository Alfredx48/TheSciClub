---
title: Map opens near you and frames the nearest places
surface: Events
type: improved
---
When you have not set a home city, the map opens near your approximate U.S. area without asking for GPS permission, and in sparser areas it zooms out enough to frame the nearest places.
Before, opening the map with no home city always started on California, and opening from a sparse area zoomed tightly into an empty screen.

## Prompts

Claude: answered questions about the new public wiki's release check and hosting.

> Where does it get the map from?

> How does it differ from our map?

> Got it, so one isn't better than the other, they serve two different purposes. Would you adopt anything from that one to improve ours?

Claude: recommended adopting two ideas from the public wiki's map: (1) a zero-permission approximate starting view via Cloudflare's `/near` when a member has no home city, and (2) framing the nearest places when opening in a sparse area so the map does not open empty.

> Adopt 1 and 2
