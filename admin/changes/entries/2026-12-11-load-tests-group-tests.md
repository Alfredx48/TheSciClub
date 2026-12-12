---
title: Load tests show group tests, everyone in one conversation
surface: Admin
type: new
ux: medium
---
The Load tests tab has a Group tests section near the top. Robots all sit in one conversation and act at the same moments, as four people on a call do, and it shows the requests a minute they make, how fast a message reached the others and whether it held, next to what happened on the Dec 11 video call.
Before, the tab showed only the nightly groups, which spread robots over many conversations, so it could not show what a few people using the app together do to the database.

![Before: Load tests tab](shots/2026-12-11-group-tests-before.jpg)
![After: Load tests tab](shots/2026-12-11-group-tests-after.jpg)
![Before: Load tests tab on a phone](shots/2026-12-11-group-tests-phone-before.jpg)
![After: Load tests tab on a phone](shots/2026-12-11-group-tests-phone-after.jpg)

## Prompts

> today we tried the app out in a call and just from 4 of us sending messages and being on the app at once it started to slow down give errors not sending messages it, instead of showing names it said deleted member and we got errors in supabase. why did the loadtest not show the same?

Claude: said the load test had partly shown it at 10 robots, and that people were busier than the robots.

> i thought you said that 5 robots move faster and are about 1-3 real members

Claude: agreed, one robot is about as busy as 1.5 to 3 members on an ordinary day, so the difference had to be a call, where everyone acts together in one conversation.

> theres no calling in the app

Claude: meant the video call the group was on, and offered a group test: robots all in one conversation, acting together, with their requests counted.

> yes

Claude: ran it on the made-up club, with 4 robots clean and 8 robots failing the way the call did.

> can we copy the data from the live db into tests and run them there as well after

Claude: loaded a copy of the live club into the test project for the run, with its own robot accounts and nothing able to reach a real person, ran the same tests there and removed the copy afterwards. At people speed 4 robots made 3 server errors, as the call did; at the slower pace 4 and 8 robots were clean.

> can you add these load tests to the load test section in the admin app
