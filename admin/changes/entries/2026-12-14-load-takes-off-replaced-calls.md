---
title: Database load takes off the calls a change replaced
surface: Admin
type: fix
ux: small
---
A change's database load now subtracts what it took away: calls taken out of the code, reads left only as a fallback for a database without the newer function (they stop once the migration is applied), calls whose code a change moved or trimmed (measured once released), and calls its entry names under `replaces:` where the code cannot show it, such as a screen that stops using a hook.
Before, only the new calls counted, so a change that swapped five reads for one showed as added load instead of a saving.

![Before: Change log, a change's database load](shots/2026-12-14-load-takes-off-replaced-before.jpg)
![After: Change log, a change's database load](shots/2026-12-14-load-takes-off-replaced-after.jpg)

## Prompts

> The load estimates on admin are inaccurate. They only count the RPC count for new functions, but do not subtract the RPC counts that the new functions replaced. Can we account for RPCs that went away with each change?
