# Working here

## Tests (owner, 2026-11-08)

The suite grows with every change and a third of each change's edits were
test files. Add tests only where they earn their upkeep.

**Write a test for:**
- a bug that really happened (the regression test for its fix)
- security, privacy and who-can-see-what rules (blocking, paused members,
  invites, admin powers, row-level security)
- legal and App Store requirements
- tricky logic: dates and time zones, paging, caches, counting

**Do not write a test for:**
- wording or copy, layout, styling
- "the button is there" with nothing behind it
- what TypeScript already guarantees
- a second case of something an existing test already covers

**Usually one new test per change**, but one for each separate security or
privacy rule the change adds, or more when the owner asks. Prefer extending
an existing test over adding a new one.

**While working**, run only the tests the change touches:
`pnpm test:related <changed files>`. Run the full `pnpm test` once, before a
push. The Check workflow runs it on every push to `main` and every PR.

## Commits (owner, 2026-11-09)

No `Co-Authored-By: Claude` line (or any Claude trailer) in commit
messages, for everyone working here.

## The repository is public (owner, 2026-12-01)

Anyone can read it, and scrapers do within days. Commit messages, branch
names, PR text, code comments and committed files must not carry:

- anything that identifies a member or user: names, emails, phone numbers,
  or details that point to one person. Write "a member", "an organizer".
- one person's sign-in, account, health or support details
- business that is not public yet: carrier or vendor registrations,
  applications, grants, deals, board or legal decisions in progress
- secrets: keys, tokens, account or project IDs, private URLs

Describe the change itself as fully as before. Who asked and anything
private goes in a private doc or the session's memory instead.

## Tests, then staging, then live (owner, 2026-11-10; staging 2026-11-26)

Every change goes `tests` → `staging` → `main`. Never push `main` without
the owner's word.

**1. tests** (https://tests.thesciclub.com, its own Supabase project). After
every change or addition, put it here and give the link to the person you
are working for. `tests` carries other people's unreleased work, so keep it
out of yours:

- Your work branch stays based on `origin/main`. **Never merge or rebase
  `tests` into it**: that pulls in everybody's unreleased commits.
- To put a commit on `tests`: `git fetch origin`, make a scratch checkout
  with `git worktree add --detach <dir> origin/tests`, copy `.env.local`
  into it, `git cherry-pick <your commit>`, run `pnpm test:related` on the
  files it touches, then `git push origin HEAD:tests` and remove the
  worktree. Never force-push `tests`.
- Database changes go to the test project first.

**2. staging** (a branch, no site of its own): what is ready for live. When
the person you are working for says a change works on tests, put the same
commits on `staging` the same way: a scratch checkout of `origin/staging`,
`git cherry-pick`, `pnpm check`, `pnpm test:related`, `git push origin
HEAD:staging`. Only what was on tests; never merge `tests` into it, never
force-push it. In the commit message, say what live will need: a migration
to apply, an edge function to deploy.

**3. live** (`main`): the owner releases, at night when hardly anybody is
using the app, so live changes as seldom as it can. They, or Claude at their
word, push `main`, change the live database and deploy edge functions to
live. Everybody else stops at `staging` and tells them it is there.

One exception: anatol may release his own work when he explicitly asks to.
Before doing it, recommend once that it go to `staging` for the owner's
release instead, to keep pushes few and at night. If he still asks, release
it as the owner would (the steps below).

To release (the owner's sessions):

1. `git fetch origin`. If `main` has commits `staging` lacks (a hotfix),
   merge `origin/main` into `staging` first.
2. On `staging`: `pnpm check` alone, then `pnpm test`. Stop if either fails.
3. Migrations in the repo but not in live's
   `supabase_migrations.schema_migrations`: apply them in one transaction,
   in order, recording each.
4. Edge functions changed since `main`
   (`git diff --name-only origin/main origin/staging -- supabase/functions`):
   check that live's copy matches `main` first, then deploy from `staging`.
5. `git push origin origin/staging:main`. `main` and `staging` are then the same.

Run `pnpm check` alone before any push, and stop if it fails.

## One release a day (owner, 2026-11-21)

Every push to `main` makes every installed app download a new copy and
reload, and several in a day felt slow and unstable. So:

- Push `main` at most once a day. Until then, changes wait on `staging`. Push
  sooner only when the person you are working for says so for that change
  (a live bug, say).
- Near the end of their day (they say they are done, or it is past 5 PM
  Pacific and a task has finished), remind them once to release, and list
  what is waiting: `git log --oneline origin/main..origin/staging`, with
  who wrote each, so everybody's work goes out together and nobody is
  surprised by it. Name what is on `tests` but not staged too.
- Releases are tagged `release-<build minute>` (.github/workflows/site.yml).
  Admin › Page speed shows each release's times, and
  .github/workflows/release-speed.yml compares the day's releases each night.

## The admin site (owner, 2026-11-22)

admin.thesciclub.com (admin/, cloudflare/admin/, vite.admin.config.ts) is
used only by the club's administrators, so it has no test copy: its changes
go straight to `staging`, and the owner may release them without waiting for
the day's release. A push that changes only those files does
not rebuild the app (.github/workflows/site.yml), so installed apps do not
reload for it. Neither does a push that changes only this file, CLAUDE.md
(2026-11-30). Two exceptions go the usual way, through `tests`: the screens
it shares with the app's Admin tab (src/routes/admin/) and database changes.

## The change log (owner, 2026-11-25)

Admin › Change log (admin.thesciclub.com) shows what is waiting on `tests`,
every release and what it brought, the changes by part of the club, and each
week in seven lines. Most of it is read from git; what git cannot say is in
`admin/changes/` (its README has the formats):

- Every change members or administrators would notice gets an entry, in the
  same commit: `admin/changes/entries/<date>-<a-few-words>.md`, with a
  title, the part of the club, whether it is new, improved or a fix, and two
  lines in plain words on what changed and how it was before. Not for
  housekeeping (a renumbered migration, formatting, notes): that is listed
  by its commit's first line.
- The entry ends with the prompts that led to the change, under
  `## Prompts`: what the person you are working for typed, as typed and in
  order, each a quote. **The whole thread (2026-12-07)**: from the prompt
  that started the work, with what was wanted and why, through every
  correction, question and answer, not only the last refinements; a change
  that refines an earlier one repeats that one's prompts. Where a prompt
  answers something you said, say it in one short line before it, starting
  `Claude:`. Read the prompts from the session's record, not from memory or
  a summary of the conversation: `node admin/prompt-thread.mjs` prints
  them, and `--check <the entry>` lists what the entry lacks
  (admin/changes/README.md). A hook runs that check before each `git commit`
  with an entry and holds the commit once (2026-12-13): when it does, start
  the thread where the work started and add what belongs, then commit again.
  An entry with no prompts at all is held every time (2026-12-15), until it
  quotes them or says why none were typed (`prompts: none, <why>`), and the
  change log marks it "No prompts". The change log shows them under the change.
  **They are public too**: first take out names (of anybody but the people
  who build the club, and of organizations that take part in it), contact
  details, codes, anything pasted or said by somebody else, and personal
  details, each with a short note in square brackets in its place. Leave out
  prompts about something else and the words that only released it.
- **A UX change (2026-12-07)**, one where a screen looks or works differently:
  its entry says how big the change is for whoever uses the screen,
  `ux: small`, `medium`, `large` or `huge` (a detail on a screen; one screen;
  a new screen, several, or another way to get something done; a part of the
  club new or different throughout: admin/changes/README.md), and has before
  and after screenshots of every screen that changed, not only the main one,
  in `admin/changes/shots/` (JPEG, at most 200 KB each), labelled
  `Before: <the screen>` and `After: <the screen>`. A screen with a field that
  brings up the keyboard is taken twice each time, keyboard down and keyboard
  up, on a phone or a phone simulator. The change log shows a change's
  screenshots in one row, each before beside its after, and opens them large
  a screen at a time (before and after side by side on a computer, a swipe
  apart on a phone), and its UX changes filter lists these changes, by size.
  **The repository is public**: take them on the test site or a scratch page
  with made-up people, never with a real member's name, face, words or place.
- Before a release, open On tests: a change marked "No entry" gets one
  first.
- Each week's summary, `admin/changes/weeks/<that week's Monday>.md`,
  seven lines at most, is written on Thursday afternoon for the Friday
  meeting (2026-12-03): what was released that week, what is staged and
  what is on tests. It goes straight to `main` (admin-only), and a link to
  it (admin.thesciclub.com/week/<Monday>), where it can be commented on,
  goes to the founders' group chat. The first release of the next week
  may add what came after Thursday.

## Installed apps must keep updating (owner, 2026-11-21)

The site is on Cloudflare (since 2026-11-20). Installed apps find a new
version through `/sw.js` and `/version.json`, so both must be fetched fresh
every time (`Cache-Control: no-cache` in netlify.toml, carried to Cloudflare
and checked by scripts/cloudflare-site-rules.test.mjs). Cloudflare's
Caching › Configuration › Browser Cache TTL must stay **Respect Existing
Headers**, or it overrides them and apps sit on an old copy. Moving hosts
again: read commit 529b7c9f first.

## Do not search Supabase's logs (owner, 2026-12-21; copy paused 2026-12-22)

**Do not search Supabase's logs**: not through the Management API
(`analytics/endpoints/logs`), an MCP server's log tool, the command line or
the dashboard's Logs pages. Supabase counts everything a search scans, not
what it returns, against a monthly limit. Reading our own tables does not
count.

**The copy into `public.request_log` is paused** (`copy-request-logs`): even
every 8 hours it used about 4 GB a day of that limit. Do not turn it on again
without the owner's word. `request_log` has nothing after 2026-12-22 and is
empty a week later; `request_log_5min` keeps its older sums for 90 days, and
Admin › Stats › App speed and Server logs stop at that day too.

Look here instead:

| Where | What it has | Kept |
| --- | --- | --- |
| Admin › Cloudflare stats (`log-worker/`) | what the app itself reports: page openings, each request's name, time and status, red messages and crashes, by app and version | 30 days, daily totals longer |
| `public.query_stats` | the database's own queries: `calls`, `total_ms`, every 15 minutes (live's only when the person you are working for says so) | 30 days |

iPhone App Store builds older than the log send it nothing, and a phone sends
when the app is put away, so the newest minutes are missing.

Administrators get a push when an hour had at least 10 server errors that
were over 5% of its requests (`private.watch_server_errors`, 20261224210000,
from the Cloudflare log).

Neither has what sign-in, the edge functions and Postgres write to their own
logs. When only those will do, ask the person you are working for first.
Then make one search, of one source, with the time inside the SQL
(`timestamp >= … and timestamp <= …`, an hour at most): the API's
`iso_timestamp_start` and `iso_timestamp_end` alone are not enough. Never
search in a loop or on a schedule.

## Screenshot review (owner, 2026-11-12)

Before you show the person you are working for screenshots of a change,
have a subagent running Fable 5.2 (the Agent tool with `model: "fable"`)
look at them. Give it the image paths and what the change was meant to do,
not your own verdict, and ask it for problems: anything cut off,
overlapping or misaligned, wording that is wrong or does not fit, things
that look broken or unfinished, and anything that does not match the
request. Fix what it finds and take the screenshots again, then send them.
Say in one line what the review caught.
