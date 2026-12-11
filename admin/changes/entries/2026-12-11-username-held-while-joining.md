---
title: The username picked while joining is held until the profile is made
surface: Joining
type: fix
---
The username step checked that a name was free, but nothing kept it: the profile, and with it the username, is only saved at the last step, so somebody else could take the name in between, and a person who left halfway and came back days later could be told at the end that it was taken.

Now the name is held for the person the moment the step shows it as available. While it is held, the availability check and the suggestions treat it as taken for everybody else, and the database refuses it to anybody else joining or changing their username. Picking another name lets the first one go, and the hold ends when the profile is made or when the saved progress expires after 90 days. If somebody else held the name a moment earlier, the step says it is taken, as it does for any taken name.

Nothing looks different. Apps already installed keep working: they do not hold names, and a refusal reads to them like any taken name.

Live needs migration `20261211000000_a_chosen_username_is_held_while_onboarding.sql`.

## Prompts

> Do we wait to check if a username is available until the end of onboarding? We should check it when a user selects a username.

> I was just told at the end the username was taken and had to start over

> That works. I think we should actually create the account as soon as the user accepts the terms of service on the before you join screen. Then keep track of what onboarding step the person left off at and take them back to it if they log back in or try to join using the same login

Told that progress is already saved and resumed, and that the username was the part nothing held:

> Build and put on staging
