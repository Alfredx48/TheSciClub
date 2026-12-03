---
title: On tests leaves out commits that stay on tests
surface: Admin
type: improved
---
On tests no longer lists commits kept on tests on purpose; admin/changes/tests-only.txt names them.
Before, a tests-only commit (like taking back the change-log commits) and the old Android notifications commit stayed listed for good, waiting for a main they will never reach.

## Prompts

> should i put those bottom 2 commits on staging that were done by me

> can you remove 1 from tests then and move 2 to the andriod branch to go on staging

> Can you remove them from the admin portal tests then
