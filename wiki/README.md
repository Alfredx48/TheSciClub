# The public wiki

The public face of the wiki, for people who are not signed in. Its own build
(`vite.wiki.config.ts`, into `dist-wiki/`), apart from the app, as the admin
site is: a change here never makes an installed app reload.

- `pnpm dev:wiki` runs it, `pnpm build:wiki` builds it.
- `.github/workflows/wiki.yml` deploys it to a Worker of its own: from `main` to
  the one behind wiki.ablebodied.org (`cloudflare/wiki-domain/` holds the name), from
  the wiki's branch to its preview.
- Every page has an address of its own, such as `/org/able-bodied-inc` (`address.ts`),
  and is written as HTML at build time, with its title and description
  (`written-pages.tsx`, `scripts/prerender-wiki.mjs`). The older `?org=` kind still works.
- Each page also says what a message app shows of a link to it (`preview.ts`): its own picture where
  that is wide enough, else `public/preview/front.jpg`.
- It is also in other languages, at `/pl/` and so on: `languages/README.md`. Pages and data are
  written in English only.
- `VITE_WIKI_LIVE=1` builds it for its real address: search engines are let in, and
  there is a sitemap.
- `public/_redirects` sends the old wiki's addresses to their pages here, and those
  with no page here to the front page.
- `public/new-version.js` is for the minutes after a release, when a page can still name scripts
  that are gone: it waits for the new ones and loads the page again, once. Keep its name.
- **It never reads members' data.** It has no Supabase client and no sign-in,
  and must not import anything that has one. Everything it shows is in `data/`
  or beside it, and is public already.
- `data/organizations.json` is a snapshot of the public facts about places and
  programs: name, website, and each of its places with its town and sports. An
  organization is listed once, with a point on the map for every place it has.
  A place names the programs that meet there, and what to know before going,
  such as that a chair is kept somewhere else. No people. It stands in
  for a public, read-only view in the database, which replaces it when the
  organizations move there. `organizations.ts` reads it.
- Every organization has a page (`/org/`, by its `slug`), which the map and the list
  open. What it says beyond the map is in `data/organization-pages.json`: what they
  offer, addresses and days, equipment, contact, photos. Only an organization's own email is in it, never a person's, and what is
  not known is left out: the page asks its readers for it. The photos that
  were on the old wiki are in `public/org-photos/`.
- **A page loads only what it shows.** All organizations together are several megabytes, so
  `organizations.ts` comes with the map (`lazy-find.tsx`) and `every-details.ts` with the map's
  filters, and nothing else may import them: the build stops if every page would. An
  organization's page has its own data in its HTML, or, when it is opened from another page,
  gets it from one of the files in `/organizations/` (`known.ts`, `bring.ts`). What other pages
  need of all organizations, such as how many there are or who has a handcycle, is worked out by
  the build: `counts.ts`, `equipped.ts`, `linked.ts` and `said.ts` (`workedOut` in
  `vite.wiki.config.ts`).
- A sport's page is at `/sport/`.
  Only the sports that are open (`sports.ts`) have one, and only their places and
  makers are listed: the others stay in the data until their guide is written.
  Cycling's begins with the types of handcycles (`handcycles.ts`).
- A single sport out of a bigger group, such as `/sport/wheelchair-basketball`, has a page too
  (`games.ts`, `game-page.tsx`): its own map, the chair made for it, models, how to play and how
  to begin. For another one, add a line to `games.ts`, its text to `data/games.json`, and its
  entry under `sports` and photo (`game-<id>`) to the guide it belongs to. The map shows who has
  the activity named there (`activities.ts`).
- The pictures are Able Bodied's own or already on its website.
- Every organization that gives grants has a page (`/grant/`), with each of its
  grants on it: when to apply, how long the money waits, who can and who can't, what to
  prepare, and the other grants to add to it. The grant guide (`/grants`) has filters, a
  calendar of the next twelve months, and all of them by date. They are in
  `data/grants.json`, edited by hand, which `grants.ts` reads:
  - `rules` and `cannot` say who can apply; `fit` says the same to the filters.
  - `step` is the order to apply in: 1 waits a year or more, 2 less, 3 must be spent at once.
    `spendFromUs` marks a time that is Able Bodied's experience, not on the funder's website.
  - `windows` and `deadlines` are days the funder posted, `usual` the days of other years.
  - `org` ties a funder to the organization it is on the map; `at` places one that only gives
    grants. `campaign` marks a place to raise money, not a grant.
- Every camp to come has a page (`/camp/`), and is listed on the page of the
  organization that runs it.
- `/camps` lists every camp by month, and `/camps/snow` those for one sport.
- The camps are in `jobs/event-ingest/camps.json`, which the club's calendar is filled
  from too.
- Grants and camps come from each organizer's own page, with the day it was
  checked.
- The map is drawn by MapLibre from OpenFreeMap: the club's own tiles cover
  the United States only, and answer only the club's addresses.
- Its look, like a trail map, is `map-style.ts`. The hills are shaded from Mapzen's
  terrain tiles on Amazon's open data; without them the map is only flatter. If
  OpenFreeMap is down, the pins and the list still work, over our own state lines.
- The pins are `pins.tsx`: the icon of the sport there (`sports.ts`), one for several
  sports, a wrench for a maker, a hand with coins for who gives grants. A map about one sport has that sport's icon in every pin.
- Lists of equipment are ordered by `order.ts`: by maker, each model's versions side by side,
  from the cheapest. The order in the data does not matter.
- A search for tennis finds the places that say they have tennis, not every team and court sport:
  `activities.ts` lists what each sport is made of, how people ask for it and how the pages say it.
  The build works out who has what (`said.ts`), so it follows the data by itself. A new activity
  needs its name in each `languages/<language>/ui.json` too.
- On a phone and on the full screen the list takes the map's place with the club's own switch
  (`view-switch.tsx`). The map stays behind it, unseen, since the list is what is in its view.
- A town, a county, a national park or an American zip code in the search takes the map there, with
  everything around it (`where.ts`), not only who is in that town. They are looked up in
  `public/towns/`, one small file for each first letter, which `towns/make.mjs` writes from GeoNames
  (CC BY 4.0, credited beside the map). What is typed goes to no other site.
- An organization's page lists what is next on the calendar of its own website, as `data/events.json`
  has it. `node wiki/events/read.mjs` writes that file: it asks each calendar of `events/feeds.json`
  (Google, Squarespace, WordPress, .ics, or what a page tells search engines) once. `only` there marks
  a place whose calendar is mostly about other things, of which only the events that say they are for
  people with disabilities are kept (`events/choose.mjs`). Board meetings, private bookings, emails,
  phone numbers and meeting links are left out.
  A title nobody has read is not shown: `--new <file>` lists those, and `--check <file>` keeps what
  was decided on them in `events/checked.json` (then `pnpm exec biome format --write wiki/events
  wiki/data/events.json`). The club's nightly import reads the American calendars with the same
  lists (`jobs/event-ingest/README.md`), and calendars of kind `club` are the club's, read by its readers.
- "Latest news" is Facebook's and Instagram's own frame with the latest posts (`news.ts`), for the
  organizations of `data/news.json`, whose frames were seen to work without signing in. Each
  is asked for only when the visitor comes near it, and the page says that they can see the visit.
