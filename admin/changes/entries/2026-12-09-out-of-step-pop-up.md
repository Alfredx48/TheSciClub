---
title: A pop-up when the database no longer matches the app, and every red error logged
surface: Everywhere
type: new
---
When the database is missing a table, column or function the app asks for, as after a database change an older copy of the app does not know, a pop-up now covers the screen. In the App Store and Google Play apps it offers Update from the App Store (or Play Store) and Open www.thesciclub.com, which opens in the phone's browser. On the website it offers Reload, which fetches the newest version. Not now puts it away until the app is next opened; the screen behind keeps its line "The club is being updated. Try again in a minute."

Before, only that line showed, and nothing said to update.

Admin › Errors now gets:
- the database's own words for such a failure, with its code, e.g. "42703: column … does not exist", marked "out of step", and for any database error the app has no sentence for, marked "unknown". Before, they stayed on the phone.
- every red error line a member is shown, counted once a visit. Before, only six places counted theirs.

As with crashes, addresses, ids and long numbers are taken out on the phone before anything is sent.

![The app](shots/2026-12-09-out-of-step-app.jpg)
![The website](shots/2026-12-09-out-of-step-website.jpg)

## Prompts

> Do we have the graceful failure in the app that shows the go to www.thesciclub.com if something fails?

> What if the database gives an error?

> For example if a table is missing or a column is gone

> We should throw at least a pop up with the link to the website and to update the app. This is the scenario I was hoping to plan for. In case we make db changes that are not backwards compatible. Can we make sure to log this as well as any other errors, which I have seen in red..
