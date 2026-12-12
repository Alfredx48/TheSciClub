---
title: An administrator can move a member to another organization
surface: Admin
type: new
ux: small
---
A member opened with **Manage** in Admin › Members now shows **Organizations**: every organization they belong to and how they came to join it, with **Remove** beside each, and a box to **add them to an organization**. Moving somebody from The SCI Club to Craig Hospital is Add on Craig Hospital, then Remove on The SCI Club.

Nobody is told, just as nobody is told when they leave. Removing works like leaving: they leave its group chat and stop getting its members-only events, and a later check-in does not put them back. An org admin stays a member of their organization; the screen says to unlink them under Representatives first. Only the club's administrators can do this.

Live needs migration `20261212000000_an_administrator_changes_a_members_organizations.sql`.

![Before: A member, opened in Admin › Members](shots/2026-12-12-member-organizations-before-open.jpg)
![After: A member, opened in Admin › Members](shots/2026-12-12-member-organizations-after-open.jpg)
![After: Adding them to an organization](shots/2026-12-12-member-organizations-after-choosing.jpg)
![After: Moved from The SCI Club to Craig Hospital](shots/2026-12-12-member-organizations-after-moved.jpg)

## Prompts

> Give Sci club admin the ability to change the membership of users. People keep getting added as members of The SCI Club when they should be members of Craig Hospital.
