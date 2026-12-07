---
title: The app starts Home's reads sooner and keeps recent reads warm across tabs
surface: Home
type: improved
---
Opening the installed app or the site's root now starts Home's reads while the app loads, reuses the signed-in member's row across screens for a minute, keeps cached tabs warm across read-only server calls, and checks a discussion room's topic list alone when its live channel connects before re-reading stats, opening posts, and likes.
Before, opening on `/` waited for the app bundle before asking for Home, read-only server calls cleared every kept tab's cache, every route change re-read the member's own row, and opening a room immediately re-read its stats, opening posts, and likes even when nothing had changed.

## Prompts

> We want to really focus on making the app load faster more consistently since we growing more now
