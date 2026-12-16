# The change log

What Admin › Change log (admin.thesciclub.com) shows, beyond what git already
records. The rule is in CLAUDE.md; `admin/changes.mjs` reads these folders.

## entries/

One file for each change members or administrators would notice, added in the
same commit as the change: `entries/<date>-<a-few-words>.md`.

```
---
title: Chat scrolls to the message you just sent
surface: Chat
type: fix
ux: small
---
Sending a message scrolls the conversation down to it, and it stays at the bottom when the keyboard opens.
Before, your own message was announced by New messages ↓ and you had to tap it.

![Before](shots/2026-11-25-chat-scroll-before.jpg)
![After](shots/2026-11-25-chat-scroll-after.jpg)

## Prompts

> When I chat with someone, every time I type a message I have to scroll to the bottom.
> There is a little down arrow saying new message.

Claude: found that the list only followed messages from other people, and asked whether to follow your own too or to make the arrow bigger.

> Just auto scroll as you type in messages.
```

- `title`: a few plain words, as a member would say it.
- `surface`: Home, Peers, Chat, Events, Me, Joining, Notifications, Admin,
  iPhone app, Behind the scenes or Other. Left out, it is worked out from the
  files the commit changed.
- `type`: `new`, `improved` or `fix`.
- `for`: only for an entry written after its change was pushed (`tests` is
  never rewritten): that change's commit first line, whole. Left out, the
  entry belongs to the commit it came in.
- `prompts` (2026-12-15): only where nobody typed any prompts for the change
  (a scheduled or automated run): `prompts: none, <why>`. The change log shows
  the reason in their place. Without it, an entry with no `## Prompts` is
  marked "No prompts" in the change log, and the commit hook holds its commit
  every time, not once.
- `ux` (2026-12-07): for a UX change, one where a screen looks or works
  differently for whoever uses it, how big that change is for them: `small`,
  `medium`, `large` or `huge`. Judge it by what the person meets, not by the
  code: the change log counts the code's size by itself, and a few lines can
  change a screen a lot.
  - `small`: a detail on a screen. Other words, an icon, spacing, one thing
    moved or restyled, something that failed and now works.
  - `medium`: one screen looks or works differently. A new control, card or
    section on it, a step added or changed.
  - `large`: a new screen, several screens changed, or another way to get
    something done.
  - `huge`: a part of the club is new or different throughout. A new area,
    the way around it, a redesign.

  The change log's **UX changes** filter shows these and narrows them by
  size, each change has its UX size on a pill, and one that has no
  screenshots says so. Leave `ux` out of a change nobody sees (speed, the
  database, a script). `ux: yes`, a UX change with no size said, is still
  read; give a size instead.
- `replaces` (2026-12-14): the database calls the change stops making that its
  code cannot show going away, comma-separated: `replaces: chat_my_threads,
  table:chat_posts` (a bare name is a function). A screen that stops using a
  hook, or a call swapped for one made in another file, leaves the old call's
  code where it was, so its load would only be added and never taken off.
  The change log subtracts what each one took before. Calls taken out of the
  code, and calls left only as a fallback for a database without the newer
  function, are found on their own; leave them out.
- Then two lines: what changed, and how it was before.
- Screenshots for every UX change, before and after, of **every screen that
  changed**, not only the main one:
  - Label them `Before: <the screen>` and `After: <the screen>`, the screen
    in the same words both times and the two next to each other
    (`![Before: Share, keyboard up](shots/…)`). The change log pairs them by
    those words, a pair under each screen's name, all in one row that scrolls
    sideways. Opened, they are shown large a screen at a time: on a computer
    a screen's before and after side by side (one at a time where side by
    side would make them much smaller, as with a computer's screenshots in a
    laptop's window), and the wheel, the arrow keys or the buttons go to the
    next screen; on a phone one picture, a swipe sideways for the other and
    a swipe up or down for the next screen. A picture shown on its own can
    be made larger with a tap, a pinch or the Zoom button, so a computer's
    screenshot can be read on a phone. So the pairing is what makes a
    change readable: a picture whose label pairs with nothing is a screen of
    its own. `Before` and `After` alone are enough for a change to one
    screen. A screen that is new has only an `After: …`.
  - A screen with a field that brings up the keyboard is shown both ways:
    `…, keyboard down` and `…, keyboard up`, before and after. Take those on
    a phone or a phone simulator, where the keyboard really comes up; a
    computer's browser has none, and the keyboard is where these screens
    break.
  - JPEG, at most 200 KB each, in `shots/`. Made-up people only (below).
- Last, under `## Prompts`: **the whole thread** (2026-12-07), from the prompt
  that started the work to the last one before the commit, as the person
  typed it and in order, each prompt a quote (`>` before every line, a blank
  line between two prompts). The change log shows them under the change,
  behind "3 prompts".
  - Start at the first prompt on the subject, not at the last refinement:
    the first one says what was wanted and why. A change that refines an
    earlier one from the same conversation repeats that one's prompts and
    adds its own.
  - Include what was typed along the way: a correction ("this is inside
    admin"), a question, the answers that chose or approved ("Yes, fix it",
    "option 1"), and what was chosen on a card Claude put up (the choice's
    words, without Claude's "(Recommended)").
  - Where a prompt answers something Claude said (a question, a choice of
    ways, a finding), say that in one short line before it, starting
    `Claude:` ("Claude: asked whether guests should be told"). One or two
    sentences in plain words, not the reply itself.
  - Leave out what was about something else, and the words that only
    released it ("Push it", "Stage for tonight").
  - **Read them from the session's record, not from memory.** A long
    conversation is summarized to make room, and the summary keeps the
    latest prompts and loses the first. `node admin/prompt-thread.mjs --from
    "<a few words of the first prompt>"` prints the thread as it was typed;
    once the entry is written, `node admin/prompt-thread.mjs --check
    <the entry>` lists every prompt typed since its first that it lacks, and
    the ones just before it. Each is added or left out on purpose.
  - **A hook checks it at commit (2026-12-13).** Sessions still wrote the
    entry from memory and skipped `--check`, so entries kept the last
    refinement ("Yes, match them") and lost the prompt that asked for the
    change. `admin/entry-prompts-hook.mjs` runs before every `git commit` in
    a Claude Code session (`.claude/settings.json`; a session that starts
    outside the repository needs it in its own settings). The first time it
    sees an entry as it is, it holds the commit and lists the prompts typed
    just before the entry's first and those since that it lacks. Add the ones
    that belong and commit again: the same entry is not held twice, so a
    prompt left out on purpose costs one look.

**The repository is public, and so are the prompts.** Before you write one
down, take out, with a short note in square brackets in its place
(`[a member]`, `[an organization]`, `[pasted text, not kept]`):

- the name of anybody but the people who build the club, and of any
  organization, team or event that takes part in it
- email addresses, phone numbers, places, codes, links that let somebody in
- what somebody else said or wrote, and anything pasted
- the same in a `Claude:` line, which is public like the rest
- health, family, money or other personal details, the typist's included

Nothing else is tidied: the typos stay.

A change with no entry is still listed, by its commit's first line, and On
tests marks it "No entry" until it has one.

## shots/

The entries' screenshots: JPEG, at most 200 KB each, named after their entry.
**The repository is public.** Take them on the test site or a scratch page with
made-up people: never a real member's name, face, words or place.

## prompts/

The prompts of the changes made before entries carried them: pulled on
2026-11-25 from the sessions that made those changes, checked one by one
against the rule above, and kept by the change's key (the first twelve hex
digits of the SHA-1 of its commit's first line, as `admin/changes.mjs` makes
it):

```
{ "<key>": { "change": "the commit's first line", "prompts": ["…", "…"] } }
```

Not added to: a new change's prompts go in its entry. Fix one here if it
says something it should not.

## weeks/

`weeks/<the week's Monday>.md`: that week in seven lines at most, one sentence
each, starting with the part of the club ("Events: …"). Written on Thursday
afternoon for the Friday meeting (2026-12-03), with what is staged and on tests
as well as what was released; Summary shows it with its comments, and
/week/<Monday> links to it. Before then, a week's summary was written once the
week (Monday to Sunday, Pacific) was over.

## Staged

Staged lists what is on `staging` and not on `main` (the owner, 2026-12-01),
and shows only while something is. A staged change leaves On tests, so each
change is in one place. A push to staging builds the admin site again, from
`main`, to bring the list up to date (.github/workflows/site.yml).

## Ready for main

On tests has a tick beside each waiting change, "Ready for main": an
administrator ticks it in the admin site once the change has been tried on the
test site. The ticks are in the club's database (`change_log_ready`,
20261125140000), not here, under the change's key, so every administrator sees
the same ones and a tick follows its change until it is on main.
