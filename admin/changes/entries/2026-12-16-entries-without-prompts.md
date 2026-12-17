---
title: Changes with no prompts are marked, and held at commit
surface: Admin
type: fix
ux: small
---
A change whose entry quotes none of the prompts that led to it now says "No prompts" in the change log, and On tests counts them. An entry made where nobody typed anything can say why instead (`prompts: none, <why>`), and the change log shows that reason. The commit hook now holds such an entry every time, even when it can't read the session's record. Before, it held the commit only once, and only in a session it could read, so entries with no prompts reached the change log with nothing to show.

![Before: Admin › Change log › On tests](shots/2026-12-16-no-prompts-before.jpg)
![After: Admin › Change log › On tests](shots/2026-12-16-no-prompts-after.jpg)

## Prompts

> I am not seeing the prompts Alfred is using to generate his changes, why is that?

Claude: found that most of his entries quote their prompts but a few speed changes have none, because the commit check holds an entry only once and only runs where it can read the session; offered to mark these in the change log and hold them every time.

> Yes please
