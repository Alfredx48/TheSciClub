---
title: Organization pages like the ones on the public wiki
surface: Events
type: improved
ux: large
---
An organization's page looks like its page on wiki.ablebodied.org: its sports on top, then photos and videos, what you can do there with days, cost and equipment, a map of its places, and how to reach it. Every organization also has an @name, such as @norcalsci, that links to its page in chat.
Before, the page had its description, events and members, and an organization could only be mentioned by its full name.

A first look, on the test site only. 202 of its 292 organizations are on the wiki; the others keep their own words in the new layout. What the wiki says and the @names come from the database once it has them (migration 20261229213000); until then from files made from the wiki (`public/organization-pages/`) and from the organizations' names. Nobody can edit them in the app yet.

![Before: Organization](shots/2026-12-29-organization-pages-before.jpg)
![After: Organization](shots/2026-12-29-organization-pages-after.jpg)
![After: Organization, further down](shots/2026-12-29-organization-pages-after-lower.jpg)
![Before: Reply, keyboard down](shots/2026-12-29-organization-pages-at-before.jpg)
![After: Reply, keyboard down](shots/2026-12-29-organization-pages-at-after.jpg)
![Before: Reply, keyboard up](shots/2026-12-29-organization-pages-at-keyboard-before.jpg)
![After: Reply, keyboard up](shots/2026-12-29-organization-pages-at-keyboard-after.jpg)

## Prompts

> I am thinking we may want to do a complete rebuild. Instead of using bookstack and being beholden to their framework and bookshelf/book/page structure we should merge wiki.ablebodied.org with the wiki in the SCI club. It should ideally be one database and set of code. wiki.ablebodied.org should be the public facing version of the wiki inside the SCI club. We should also point people to the SCI club on the wiki to join the discussion and register for events.

Claude: built the public wiki first, with a page for each organization.

> I do want o consolidate the organization pages in the app with the wiki. They should be in sync. Admins inside the app should be able to edit them..

Claude: suggested one table for organizations' public pages, which the app and the wiki both read.

> Will this new table allow for rich markdown, which could make the pages fully editable by admins? How would editing look like. I think we can replace the orgs that are in the app by the ones we have. Move the rest to the new format.

> Could we just put this on tests for now. See how the pages in the app would update? I think this plan makes sense. Should we get rid of shortcodes? I do want to have @ names for each org so we could comment them in easily, but these should not be short codes/.

> We will still have an external update form so we do not force orgs to be in the club to update?

Claude: yes, the form stays.

> I think we should aim at replicating the page as it looks on wiki.abelbodied.org. Let's use real data here.
