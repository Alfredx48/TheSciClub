---
title: Change log: every UX change has a size, small, medium, large or huge, to filter by
surface: Admin
type: new
ux: medium
---
Each UX change in the change log says how big it is for whoever uses the screen: small (a detail on a screen), medium (one screen looks or works differently), large (a new screen, several, or another way to get something done) or huge (a part of the club new or different throughout). UX changes now has a line of its own under the other filters; turned on, UX size chips open beside it to narrow the list, with Not sized for a UX change whose entry says none. Each UX change has its size on a pill, and On tests counts them by size and says what each size means. The 127 UX changes so far are sized, 49 of them changes that had no screenshots and were not listed as UX changes.
Before, a UX change was only marked as one, and the only size was the code's, counted from lines; that one is now called Code size.

![Before: The change log on a computer](shots/2026-12-07-ux-sizes-log-before.jpg)
![After: The change log on a computer](shots/2026-12-07-ux-sizes-log-after.jpg)
![Before: The UX changes filter on](shots/2026-12-07-ux-sizes-filter-before.jpg)
![After: The UX changes filter on](shots/2026-12-07-ux-sizes-filter-after.jpg)
![The Large UX changes chosen](shots/2026-12-07-ux-sizes-filter-large.jpg)
![Before: The pills under a change](shots/2026-12-07-ux-sizes-pills-before.jpg)
![After: The pills under a change](shots/2026-12-07-ux-sizes-pills-after.jpg)
![Before: On tests, its summary and key](shots/2026-12-07-ux-sizes-tests-before.jpg)
![After: On tests, its summary and key](shots/2026-12-07-ux-sizes-tests-after.jpg)
![On tests: each change with its UX size](shots/2026-12-07-ux-sizes-tests-list.jpg)
![Before: The filter on an iPhone, keyboard down](shots/2026-12-07-ux-sizes-phone-kb-down-before.jpg)
![After: The filter on an iPhone, keyboard down](shots/2026-12-07-ux-sizes-phone-kb-down-after.jpg)
![Before: The filter on an iPhone, keyboard up](shots/2026-12-07-ux-sizes-phone-kb-up-before.jpg)
![After: The filter on an iPhone, keyboard up](shots/2026-12-07-ux-sizes-phone-kb-up-after.jpg)
![The Large UX changes chosen, on an iPhone](shots/2026-12-07-ux-sizes-phone-large.jpg)
![Before: The pills under a change, on an iPhone](shots/2026-12-07-ux-sizes-phone-pills-before.jpg)
![After: The pills under a change, on an iPhone](shots/2026-12-07-ux-sizes-phone-pills-after.jpg)

## Prompts

> We need to make admin more useful. First off, we are not capturing the entire prompt thread. When I look at prompts it seems they are refinement prompts, but the initial prompt and reasoning is lost. Can we make sure to capture the full prompt thread?

Claude: made a change's prompts the whole thread, and was reading earlier entries' threads back from the session records when the next prompt came.

> Also, can we have a filter up top to select changes that have UX changes. From now on, when we make UX changes, we should get screenshots of all the screens that change. All these screens should be uploaded to admin. If a screenshot has an entry field where the keyboard is pulled up. Take screenshots with the keyboard active and it not active. Ideally we have a way to scroll the before and after in one scrollable gallery.

Claude: added the UX changes filter and the one-row gallery, and asked whether to mark the earlier UX changes that have no screenshots, so the filter finds them too.

> Could we also categorize the UX changes as , small, medium, large, and huge?
