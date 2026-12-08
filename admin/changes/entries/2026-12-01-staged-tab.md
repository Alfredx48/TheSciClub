---
title: The change log has a Staged tab
surface: Admin
type: new
ux: medium
---
The change log has a Staged tab, between On tests and On main, that lists what is on staging waiting for the next release; it shows only while something is staged. A staged change leaves On tests, so each change is in one place: On tests, Staged or On main.
Before, On tests listed staged changes along with everything else, with no way to tell what was already queued.

![Staged](shots/2026-12-01-staged-tab.jpg)

## Prompts

> On the change log, do not list things that are in tests database than are on staging. Staging is a branch for us to queue changes to main and only push once. Only show changes on tests in the change log if they are not in staging or main

> what happened to myles changes on tests and why is a fix to the admin portal on tests? myles changes should still be on tests and that fix should not be on tests

> do 1 and 2 add a tab for staged changes but hide it when theres nothing on it
