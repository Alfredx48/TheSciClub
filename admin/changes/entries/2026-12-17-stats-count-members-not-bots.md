---
title: Admin stats count members, not API key bots
surface: Admin
type: fix
---
The bot each API key posts as is no longer counted anywhere in Admin's stats: members, joined, the sign-up and come-back funnels, retention, devices, what members wrote, or the Members list and its totals. Before, every bot counted as a member who joined, and its messages and posts as a member's activity.

## Prompts

> [pasted text, not kept: the brief for API keys]

Claude: found the App Feedback room, and asked who may make keys, where the page lives, who a key posts as, and whether a key is shown once and expires.

> Administrators only

> Admin site

> sure a bot account, allow specifying a custom name

> shown once, default 1 year expiry, no custom expiry yet (to keep it simple)

> wait what are sign in keys, confirm with me first

Claude: explained that the admin site's Keys & renewals tab is about Apple sign-in and what the club renews, not API keys, and asked whether to put API keys under Building.

> nvm ignore my q, continue

Claude: built API keys, put them on tests, and said that Admin › Stats still counted each key's bot as a member; asked whether to run the admin site here against the test database.

> admin stats should not count bots as members. Yes run admin site here it here so i can test it against the tst db
