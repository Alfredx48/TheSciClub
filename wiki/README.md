# The public wiki

The public face of the wiki, for people who are not signed in. Its own build
(`vite.wiki.config.ts`, into `dist-wiki/`), apart from the app, as the admin
site is: a change here never makes an installed app reload.

- `pnpm dev:wiki` runs it, `pnpm build:wiki` builds it.
- **It never reads members' data.** It has no Supabase client and no sign-in,
  and must not import anything that has one. Everything it shows is in `data/`
  or beside it, and is public already.
- `data/organizations.json` is a snapshot of the public facts about places and
  programs: name, town, website and sports. No emails, no people. It stands in
  for a public, read-only view in the database, which replaces it when the
  organizations move there. `organizations.ts` is the only file that reads it.
- `camps.ts` and `grants.ts` are written by hand from each organizer's own
  page, with the day it was checked.
- The map is drawn by MapLibre from OpenFreeMap: the club's own tiles cover
  the United States only, and answer only the club's addresses.
- It is kept out of search engines (`index.html`, `public/robots.txt`) until
  it is ready to be found. Before then, its pages should be written as HTML at
  build time, as the legal pages are (`scripts/prerender-legal.mjs`).
