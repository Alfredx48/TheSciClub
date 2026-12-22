---
title: Request an invite keeps a member's code screen through a reload
surface: Joining
type: fix
ux: small
---
A member who asks for an invite with their own email or number gets a code to log in, and that screen now stays through a reload, says when the code was sent, and offers Resend after a minute; asking again opens it without sending another.
Before, a reload (an app update lands just as they go to their email) went back to the empty form, and asking again sent a second code or said too many were asked for.

![Before: Code screen](shots/2026-12-22-request-invite-code-before-sent.jpg)
![After: Code screen](shots/2026-12-22-request-invite-code-after-sent.jpg)
![Before: Code screen, after a reload](shots/2026-12-22-request-invite-code-before-reload.jpg)
![After: Code screen, after a reload](shots/2026-12-22-request-invite-code-after-reload.jpg)

## Prompts

Claude: staged the sign-in code screen fix, and offered to fix the same reload problem on Request an invite next.

> Ok sounds good.
