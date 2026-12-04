---
title: Adding a photo in the iPhone app says "There are no open photo slots."
status: fixed, not released
surface: iPhone app
found: 2026-11-28
affects: iPhone App Store app 1.6.1 (the App Store's current version since 28 Nov), and TestFlight 1.6.1
introduced:
  - Limit photo selection in the iPhone library picker
  - Photographs: as many as a member wants, not four
fixed:
  - Photo in a post, a reply or a chat works in the iPhone app again: its picker took at most 6 photos while those take 50, and said "There are no open photo slots." It now takes up to 50 (the owner, 2026-11-28)
---
## What members saw

In the iPhone app, the photo button in a chat, a reply or a post, conversations opened from Home included, does nothing but say "There are no open photo slots." Members who installed the app from the App Store still see it, new installs included, because the App Store still offers 1.6.1. On the website and in the Home Screen app it works.

## Why it happened

Two changes, each right alone. The first (20 Nov) gave the iPhone app its own photo picker, which accepted at most 6 photos at a time; chat then took at most 4, so it never mattered. The second (22 Nov) let a message take 50 photos, and the app began asking the picker for room for up to 50. The picker refused anything over 6, and its refusal said "no open photo slots", which read as if the message were full. Nothing tied the picker's limit to the app's, and the picker is in the iPhone app's own code, so it reached members only in a new iPhone build: 1.6.1 (27 Nov) was the first with both changes, and the App Store has offered it since 28 Nov.

## Where the fix is

On 28 Nov the picker was changed to take up to 50, in iPhone build 1.6.2 and every build since (1.7.0, 1.8.0). None of them is on the App Store yet: it still offers 1.6.1. The fix reaches members when a newer build is submitted and released in App Store Connect. Until then, photos can be added from thesciclub.com.

## How we will catch the next one

- Done: a test holds the picker's limit to the most photos a post, a chat or an event takes (src/lib/use-photo-picker.test.ts). Raising the app's limit past the picker's now fails the tests before it can ship.
- Done (on tests, 4 Dec): Admin › Crashes › Errors members saw counts every error the app shows when adding photos or sending, by screen, device and app version. An error that only one iPhone build shows stands out there within a day, instead of when a member mentions it.
- To do: the picker should open with as many as it can take rather than refuse, and say plainly what went wrong, so a mismatch like this one degrades instead of blocking.
- To do: before each App Store submission, add a photo in a chat, a reply, a post and an event in the TestFlight build.
- To do: show the App Store's current version beside the newest TestFlight build on Admin › Releases, so a fix waiting in TestFlight for days is seen.
