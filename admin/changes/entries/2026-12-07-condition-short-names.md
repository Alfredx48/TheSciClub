---
title: Long conditions fit beside a name
surface: Chat
type: improved
ux: small
---
In bylines on Home and in Chat, a listed condition shows by the short name people use (CIDP, MS, NMOSD, Spinal AVM), and a typed one longer than about 20 letters is cut to its first whole words and "…" ("Critical illness…"); a tap on it, or hovering, shows the whole name, which screen readers always read. Peers cards and profiles still show the full name.
Before, the whole name went in the pill, so a condition like "CIDP (chronic inflammatory demyelinating polyneuropathy) · C6" filled the line and wrapped onto a second one.

![Before: Home, a typed condition that fits](shots/2026-12-07-condition-short-home-before.jpg)
![After: Home, a typed condition that fits](shots/2026-12-07-condition-short-home-after.jpg)
![Before: Home, a listed condition](shots/2026-12-07-condition-short-cidp-before.jpg)
![After: Home, a listed condition](shots/2026-12-07-condition-short-cidp-after.jpg)

## Prompts

> how should we better display people with longer disorders or diseases. Since some of them don’t have a level but some are too long

Claude: suggested a short name for each listed condition, a cutoff for typed ones, an optional badge name the member picks, and the full name on a tap, and asked which to build.

> Will it add rpc or overhead on extra loading to know which to display or is it all done in the pre done in the server?

Claude: answered that the first, second and fourth add no request: the name already arrives with the rest of the byline.

> Can you do steps 1 2 and 4 on the test db and add some long diagnosis, add the one I showed you in the screen shot

Claude: put it on the test site and, asked, had made-up members message the account, post on Home and start a group.

> I feel like it's still too long
