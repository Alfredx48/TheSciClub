---
title: Admin › Errors names database errors in plain words
surface: Admin
type: new
---
Admin › Errors now lists what the database said when a member was only shown a sentence, under "The database refused". When the app asked for a table, column or function that is not there, it says this copy of the app and the database no longer match, and that the member was shown a pop-up to update the app or open the website. Any other database error the app has no sentence for says so.

Red error lines are now all counted, so the shown errors include ones marked "an error line".

These start arriving once the app change on tests reaches members.

## Prompts

> We should throw at least a pop up with the link to the website and to update the app. This is the scenario I was hoping to plan for. In case we make db changes that are not backwards compatible. Can we make sure to log this as well as any other errors, which I have seen in red..
