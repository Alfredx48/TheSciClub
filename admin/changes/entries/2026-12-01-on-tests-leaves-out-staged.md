---
title: On tests leaves out what is already staged
surface: Admin
type: improved
---
The change log's On tests lists only changes that are on tests and not yet on staging or main. A staged change shows again under the release that takes it to main.
Before, On tests also listed changes already queued on staging, as if they still had to be moved on.

## Prompts

> On the change log, do not list things that are in tests database than are on staging. Staging is a branch for us to queue changes to main and only push once. Only show changes on tests in the change log if they are not in staging or main
