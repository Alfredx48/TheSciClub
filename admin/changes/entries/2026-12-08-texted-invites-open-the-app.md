---
title: A texted invite's link opens the iPhone app
surface: Join
type: fix
---
Tapping the link in a texted invite now opens the iPhone app when it is installed, as an emailed invite's link and an event's QR code already did. It opened the browser instead.

The site tells iPhones which of its links belong to the app. Every /join link stayed in the browser except an emailed invite (?invite=) and an event code (?from=). A texted invite's link, /join?text=…, was never added to that list when invites by text came in.

iPhones fetch the list again through Apple's cache, which can take up to a day, and whenever the app is installed or updated. A link pasted into Safari's address bar still opens in Safari.

## Prompts

> Why do texted links not open the app?

> Push to staging
