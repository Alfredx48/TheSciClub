/**
 * The event drafts: BORP's and Shared Adventures' own calendars, ParaCliffHangers' own page and
 * every event Adaptive Rec Hub has nearby, read, matched and checked, for public.event_drafts, and
 * from there on the calendar for the sources switched on in the database.
 *
 *   node drafts/run.js
 *
 * Reads the calendars, asks which events are new or changed, has the agent check those, saves them
 * and puts them on the calendar, then has it look for events the reading passed over (./lists.js).
 * EVENT_DRAFTS_URL is the event-drafts function's address, which also says which database:
 * the only way this reaches one (./save.js). Pages are kept in the folder for the run, so none is
 * asked for twice.
 *
 *   --folder=<path>  default /tmp/event-drafts, emptied first
 *   --samples=<path> saved pages in place of the sites
 *   --now=<time>     as if it were then
 *   --read-only      stops after reading, and reaches no database
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { borpEvents } from '../scrapers/borp-calendar.js';
import { addDays, dayIn, fetchText } from '../scrapers/http.js';
import { icsEvents } from '../scrapers/ics-events.js';
import { meetupEvents, PAGE_URL, readMeetups } from '../scrapers/paracliffhangers-meetups.js';
import { caseOf, checkEvents } from './agent.js';
import { borpPageFor, pageWords } from './borp-pages.js';
import { HUB_LIST, HUB_LIST_REQUEST, hubEvents, hubListWords } from './hub.js';
import { borpWords, calendarWords, checkLists } from './lists.js';
import { findOriginal, heldTo } from './match.js';
import { publishDrafts, readKey, saveDrafts, saveLists, toCheck } from './save.js';

const BORP_CALENDAR = 'https://youthsports-pixel.github.io/borp-calendar/calendar-data.json';
const SHARED_ADVENTURES_CALENDAR =
  'https://calendar.google.com/calendar/ical/sharedadventures.santacruz%40gmail.com/public/basic.ics';
/** How far ahead, in days: past the last month either calendar has. */
const AHEAD = 120;
/** What robots.txt asks for between two requests, or a polite pause where it says nothing. */
const PAUSE_MS = { 'adaptiverechub.org': 10_000 };

const log = (line) => console.log(line);

/** A page's text, asked for once and kept in `pages`; `offline` never asks a site. */
export function pageLoader(pages, { offline = false } = {}) {
  const lastAt = new Map();
  return async (url, init) => {
    const file = join(pages, sampleName(url));
    if (existsSync(file)) return readFileSync(file, 'utf8');
    if (offline) throw new Error(`No saved page for ${url}`);
    const { host } = new URL(url);
    const wait = (lastAt.get(host) ?? 0) + (PAUSE_MS[host] ?? 2_000) - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    const text = await fetchText(url, init);
    lastAt.set(host, Date.now());
    writeFileSync(file, text);
    return text;
  };
}

/** The file a saved page is in. */
export const sampleName = (url) => createHash('sha256').update(url).digest('hex').slice(0, 16);

/** Whose own calendar a hub event is held to, by its host. Any other host is only on the hub. */
const OWNERS = [
  [/^BORP\b/i, 'borp'],
  [/^Shared Adventures\b/i, 'shared-adventures'],
  [/^ParaCliffHangers\b/i, 'paracliffhangers'],
];
export const ownerOf = (host) => OWNERS.find(([name]) => name.test(host ?? ''))?.[1] ?? null;

/** BORP's class on another organizer's calendar: its sign-up link is BORP's. */
const borpSignUp = ({ registration_url: link }) =>
  /^https:\/\/(www\.borp\.org|borp\.app\.neoncrm\.com)\//.test(link ?? '');

/** Every source's events, and its own words with what of them the events are meant to cover. */
async function readSources(load, now) {
  const today = dayIn('America/Los_Angeles', now);
  const window = { fromDay: today, untilDay: addDays(today, AHEAD) };
  const borpFile = JSON.parse(await load(BORP_CALENDAR));
  const borp = borpEvents(borpFile, {
    ...window,
    // Climbing comes from ParaCliffHangers, who run it.
    options: { exclude_categories: ['climbing'] },
  });
  const ics = await load(SHARED_ADVENTURES_CALENDAR);
  if (!ics.includes('BEGIN:VCALENDAR')) throw new Error('Shared Adventures’ calendar is not one.');
  const shared = icsEvents(ics, { ...window, options: { host_name: 'Shared Adventures' } }).map(
    (event) => ({ ...event, registration_url: event.url, status: 'on' }),
  );
  // The chapters the hub's list reaches; its other ones are in today's import only.
  const meetups = await load(PAGE_URL);
  const nearby = readMeetups(meetups).filter((m) => m.region === 'Northern California');
  const { events, warnings } = meetupEvents(nearby, { now });
  for (const warning of warnings) log(`  ! ParaCliffHangers: ${warning}, no dates made`);
  if (events.length === 0)
    throw new Error('ParaCliffHangers’ page has no meetup that can be read.');
  // The whole page, not the lines read for this meetup: a line passed over shows only there.
  const page = { from: PAGE_URL, text: pageWords(meetups) };
  const climbing = events.map((event) => ({ ...event, status: 'on', raw: { source_page: page } }));
  const hub = await hubEvents(load, {
    skip: ({ host_name, title }) => ownerOf(host_name) === 'borp' && /climb/i.test(title),
  });
  // BORP's file has no descriptions. The hub's come first; the program page's are the fallback.
  const described = borp.map((event) => ({
    ...event,
    program_page: borpPageFor(event),
    description: hubCopyOf(event, hub)?.description ?? '',
  }));
  const lastClimb = events.reduce((last, { start_time: at }) => (at > last ? at : last), '');
  return {
    read: { borp: described, 'shared-adventures': shared, paracliffhangers: climbing, hub },
    lists: {
      borp: [
        borpWords(borpFile, today),
        `Every session through ${window.untilDay}, but for the category "climbing". Closed and cancelled ones (status 1 and 2) are in it too.`,
      ],
      'shared-adventures': [
        calendarWords(ics, today),
        `Every date from today through ${window.untilDay}.`,
      ],
      paracliffhangers: [
        page.text,
        `The meetups under "Northern California" only, each date through ${dayIn('America/Los_Angeles', new Date(lastClimb))}. "Climbing meetup in <city>" is that city's.`,
      ],
      hub: [
        hubListWords(await load(HUB_LIST, HUB_LIST_REQUEST)),
        'One date, the next, for each listing. The source can give a later date of a repeating event, so compare listings by name and place, not by date. BORP’s climbing listings are left out on purpose.',
      ],
    },
  };
}

/** BORP's page about the program: the second source for its times, and for its words if need be. */
async function pageFor(load, { program_page: url }) {
  if (!url) return null;
  try {
    return { from: url, text: pageWords(await load(url)) };
  } catch (error) {
    log(`  ! ${url} was not read: ${error.message}`);
    return null;
  }
}

/** The hub's listing of an event: of that date, else of the same program. */
const hubCopyOf = (event, hub) => {
  const described = hub.filter((copy) => copy.description && ownerOf(copy.host_name) === 'borp');
  return (
    described.find((copy) => findOriginal(copy, [event])?.match === 'copy') ??
    described.find((copy) => sameProgram(copy, event))
  );
};

/** The hub lists one date of a repeating program: its words are for every date of it. */
const sameProgram = (copy, event) =>
  findOriginal({ ...copy, start_time: event.start_time, registration_url: null }, [event])
    ?.match === 'copy';

/** Every event still to come, with its source, its key and what it is another copy of. */
async function readAll(load, now) {
  const { read, lists } = await readSources(load, now);
  const items = Object.entries(read).flatMap(([source, events]) =>
    events
      .filter((event) => Date.parse(event.start_time) > now.getTime())
      .map((event) => {
        const passedOn = source === 'shared-adventures' && borpSignUp(event);
        const owner = passedOn ? 'borp' : source === 'hub' ? ownerOf(event.host_name) : null;
        const found = owner ? heldTo(event, read[owner], { passedOn }) : null;
        const copy = found
          ? { source: owner, id: found.event.external_id, match: found.match }
          : undefined;
        return {
          source,
          event,
          copy,
          note: found?.note,
          original: found?.ask ? found.event : null,
        };
      }),
  );
  const sources = Object.entries(lists).map(([source, [words, covers]]) => ({
    source,
    words,
    covers: `${covers} Events that have already started are left out.`,
    events: items.filter((item) => item.source === source).map(({ event }) => event),
  }));
  return { items, names: Object.keys(read), sources };
}

async function check(load, items) {
  const cases = [];
  for (const { event, original } of items) {
    const page = await pageFor(load, event);
    cases.push(caseOf(event.external_id, event, { page, original }));
  }
  const events = new Map(items.map(({ event }) => [event.external_id, event]));
  const { results } = await checkEvents(cases, events, { log });
  const pages = new Map(cases.map((asked) => [asked.id, asked.page?.from]));
  return items.map((item) => {
    const { external_id: id } = item.event;
    const result = results.get(id) ?? null;
    const copy = item.copy && { ...item.copy };
    if (copy?.match === 'maybe' && result?.same === 'yes') copy.match = 'copy';
    if (copy?.match === 'maybe' && result?.same === 'no') copy.match = 'different';
    // Said by the code, over an answer that did not know it.
    const noted = item.note && result ? { ...result, verdict: 'unsure', note: item.note } : result;
    return { ...item, copy, result: noted, page: pages.get(id) };
  });
}

const countBy = (items, of) => {
  const counts = {};
  for (const item of items) counts[of(item)] = (counts[of(item)] ?? 0) + 1;
  return Object.entries(counts)
    .map(([name, count]) => `${name} ${count}`)
    .join(', ');
};

async function main() {
  const option = (name) =>
    process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
  const readOnly = process.argv.includes('--read-only');
  const url = process.env.EVENT_DRAFTS_URL;
  if (!url && !readOnly) throw new Error('EVENT_DRAFTS_URL is not set: there is nowhere to save.');
  const folder = option('folder') ?? '/tmp/event-drafts';
  const samples = option('samples');
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(join(folder, 'pages'), { recursive: true });
  const load = pageLoader(samples ?? join(folder, 'pages'), { offline: Boolean(samples) });

  const now = new Date(option('now') ?? Date.now());
  const { items, names, sources } = await readAll(load, now);
  log(`Read: ${countBy(items, ({ source }) => source)}`);
  if (readOnly) return;

  const keyed = items.map((item) => ({ item, ...readKey(item.source, item.event) }));
  const wanted = await toCheck(url, names, keyed);
  const chosen = keyed.filter(({ key }) => wanted.has(key)).map(({ item }) => item);
  log(`New or changed: ${chosen.length}`);
  if (chosen.length > 0) {
    const checked = await check(load, chosen);
    log(`Checked: ${countBy(checked, ({ result }) => result?.verdict ?? 'not checked')}`);
    log(`Saved: ${await saveDrafts(url, checked)}`);
  }

  // Every time: an event may have been held since, or its source only now switched on.
  const { added, changed, cancelled } = await publishDrafts(url);
  log(`Calendar: ${added} added, ${changed} changed, ${cancelled} cancelled`);

  // Every time: an event the reading passed over is not among the new or changed ones.
  const lists = await checkLists(sources, dayIn('America/Los_Angeles', now), { log });
  for (const { source, missing, extra } of lists) {
    for (const { what, when } of missing) log(`Missing: ${source}, ${what}, ${when}`);
    for (const { what, when } of extra) log(`Extra: ${source}, ${what}, ${when}`);
  }
  log(`Lists checked: ${lists.map(({ source }) => source).join(', ') || 'none'}`);
  if (lists.length > 0) await saveLists(url, lists);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
