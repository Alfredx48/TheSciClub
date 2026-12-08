---
title: Deep links fetch far fewer tiny scripts and non-map screens never pull in MapLibre
surface: Behind the scenes
type: improved
for: Consolidate shared icon and event chunks and isolate MapLibre in Vite build
---
In the Vite build, MapLibre's chunk no longer absorbs shared icons (like the zoom plus/minus icons used by the photo viewer), which previously caused non-map screens such as member profiles to download the 1 MB map library.
Lazy-loaded icons and shared event helpers are also grouped into two shared chunks instead of dozens of sub-5 KB files, cutting the number of script requests needed when opening an event link directly on a phone.

## Prompts

> start with pulling the top cpu consuming queries from pro with the live data on it so its realistic
