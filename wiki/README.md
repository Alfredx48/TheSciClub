# The public wiki

The public face of the wiki, for people who are not signed in. Its own build
(`vite.wiki.config.ts`, into `dist-wiki/`), apart from the app, as the admin
site is: a change here never makes an installed app reload.

- `pnpm dev:wiki` runs it, `pnpm build:wiki` builds it.
- Its preview is a Worker of its own, which `.github/workflows/wiki.yml` deploys
  on each push to the wiki's branch (`cloudflare/wiki/wrangler.toml`).
- **It never reads members' data.** It has no Supabase client and no sign-in,
  and must not import anything that has one. Everything it shows is in `data/`
  or beside it, and is public already.
- `data/organizations.json` is a snapshot of the public facts about places and
  programs: name, website, and each of its places with its town and sports. An
  organization is listed once, with a point on the map for every place it has.
  A place names the programs that meet there, and what to know before going,
  such as that a chair is kept somewhere else. No people. It stands in
  for a public, read-only view in the database, which replaces it when the
  organizations move there. `organizations.ts` is the only file that reads it.
- Every organization has a page (`?org=`, by its `slug`), which the map and the list
  open. What it says beyond the map is in `data/organization-pages.json`: what they
  offer, addresses and days, equipment, contact, photos. It is loaded with the first
  such page. Only an organization's own email is in it, never a person's, and what is
  not known is left out: the page asks its readers for it. The photos are still on
  today's wiki, and have to move before that does.
- A sport's page is the same file with `?sport=` in its address (`app.tsx`).
  Cycling's also has the styles of handcycles (`handcycles.ts`): what they are
  good for, and how many models today's wiki lists of each.
- The pictures are Able Bodied's own or already on its website.
- Every organization that gives grants has a page (`?grant=`), with each of its
  grants on it: when to apply, how much, who can, what to prepare. The grant
  guide (`?grants=`) lists them all by date. They are in `data/grants.json`, which
  `grants.ts` reads; `campaign` marks a place to raise money, not a grant.
- Every camp to come has a page (`?camp=`), and is listed on the page of the
  organization that runs it.
- `?camps=` lists every camp by month, and `?camps=snow` those for one sport.
- The camps are in `jobs/event-ingest/camps.json`, which the club's calendar is filled
  from too.
- Grants and camps come from each organizer's own page, with the day it was
  checked.
- The map is drawn by MapLibre from OpenFreeMap: the club's own tiles cover
  the United States only, and answer only the club's addresses.
- It is kept out of search engines (`index.html`, `public/robots.txt`) until
  it is ready to be found. Before then, its pages should be written as HTML at
  build time, as the legal pages are (`scripts/prerender-legal.mjs`).
