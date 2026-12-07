---
title: The app starts Home's reads sooner and skips repeat reads when switching tabs
surface: Home
type: improved
---
Opening the installed app or the site's root now starts Home's reads while the app loads, reuses the signed-in member's row across screens for a minute, keeps cached tabs warm across read-only server calls, and skips duplicate reads when live channels first connect.
Before, opening on `/` waited for the app bundle before asking for Home, read-only server calls cleared every kept tab's cache, every route change re-read the member's own row, and live channels immediately repeated reads a screen had just made.

## Prompts

> We want to really focus on making the app load faster more consistently since we growing more now
