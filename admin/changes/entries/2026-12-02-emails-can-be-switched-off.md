---
title: Every email that can be switched off has an Unsubscribe link, and Me has Email settings
surface: Me
type: new
ux: medium
---
Me › Settings has a new Email section: All of these, plus a switch each for event reminders, requests waiting on you, and, for administrators, the Monday email. Every one of those emails ends with Unsubscribe, which opens it. An invitation from a person stays on. Guests outside the club get an Unsubscribe link that stops their emails with one tap, without signing in.
Before, only the day-before reminder could be switched off, under Notifications. The other emails had no way to stop them, and guests had none at all.

![Email settings on Me, and a guest's Unsubscribe page before and after](shots/2026-12-02-emails-can-be-switched-off.jpg)

## Prompts

> Can we add an unsubscribe link to all e-mails, which takes the user to https://thesciclub.com/me?tab=settings. Also add an toggle section for e-mails. Add a toggle for event reminder, question notifications, or all. Add a toggle for any other types of notifications we send by e-mail.

Claude: said the club sends no emails about questions, and asked which email “question notifications” meant: event reminders, invitations to an invite-only event, or the “waiting on you” email.

> "Waiting on you" email

Claude: asked which emails should carry the unsubscribe link, since sign-in codes and invite links are sent because the person asked for them.

> Every email that can be switched off

Claude: asked what the unsubscribe link should do for guests outside the club, who have no Me page.

> One-click stop for guests

> I think we should actually not let people turn off event invites easily. These are from individuals.. wdyt?

Claude: agreed, and proposed keeping the one-tap stop only on invitations to guests outside the club, who would otherwise mark them as spam.

> Yes, make that change and put it on tests/ staging
