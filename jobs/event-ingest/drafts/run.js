/**
 * The event drafts: BORP's and Shared Adventures' own calendars, ParaCliffHangers' own page and
 * every event Adaptive Rec Hub has nearby, read, matched and checked, for public.event_drafts.
 * Nothing members see changes.
 *
 *   node drafts/run.js read                 reads the calendars, writes ask.sql
 *   node drafts/run.js check --keys=<...>   checks those events, writes save-01.sql and so on
 *
 * Between the two and after, a Claude session runs the files on the test database through its
 * Supabase connector (./save.js says why). Pages are kept in the folder until the next `read`,
 * so none is asked for twice.
 *
 *   --folder=<path>  default /tmp/event-drafts
 *   --samples=<path> saved pages in place of the sites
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
import { hubEvents } from './hub.js';
import { findOriginal } from './match.js';
import { askedKeys, askSql, readKey, saveFiles } from './save.js';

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

/** Every source's events. */
async function readSources(load, now) {
  const today = dayIn('America/Los_Angeles', now);
  const window = { fromDay: today, untilDay: addDays(today, AHEAD) };
  const borp = borpEvents(JSON.parse(await load(BORP_CALENDAR)), {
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
  const nearby = readMeetups(await load(PAGE_URL)).filter(
    (m) => m.region === 'Northern California',
  );
  const { events, warnings } = meetupEvents(nearby, { now });
  for (const warning of warnings) log(`  ! ParaCliffHangers: ${warning}, no dates made`);
  if (events.length === 0)
    throw new Error('ParaCliffHangers’ page has no meetup that can be read.');
  const climbing = events.map((event) => ({
    ...event,
    status: 'on',
    raw: { page_says: event.description },
  }));
  const hub = await hubEvents(load, {
    skip: ({ host_name, title }) => ownerOf(host_name) === 'borp' && /climb/i.test(title),
  });
  return { borp, 'shared-adventures': shared, paracliffhangers: climbing, hub };
}

/** The second source for an event without a description: BORP's page, else the hub's copy. */
async function pageFor(load, event, copies) {
  const url = borpPageFor(event);
  if (url) {
    try {
      return { from: url, text: pageWords(await load(url)) };
    } catch (error) {
      log(`  ! ${url} was not read: ${error.message}`);
    }
  }
  if (event.description) return null;
  const copy = copies.find((one) => one.description && findOriginal(one, [event]));
  const alike = copy ?? copies.find((one) => one.description && sameProgram(one, event));
  return alike ? { from: alike.external_id, text: alike.description } : null;
}

/** The hub lists one date of a repeating program: its words are for every date of it. */
const sameProgram = (copy, event) =>
  /^BORP\b/i.test(copy.host_name) &&
  findOriginal({ ...copy, start_time: event.start_time, registration_url: null }, [event])
    ?.match === 'copy';

/** Every event still to come, with its source, its key and what it is another copy of. */
async function readAll(load, now) {
  const read = await readSources(load, now);
  const items = Object.entries(read).flatMap(([source, events]) =>
    events
      .filter((event) => Date.parse(event.start_time) > now.getTime())
      .map((event) => {
        const owner = source === 'hub' ? ownerOf(event.host_name) : null;
        const found = owner ? findOriginal(event, read[owner]) : null;
        const copy = found
          ? { source: owner, id: found.event.external_id, match: found.match }
          : undefined;
        return { source, event, copy, original: found?.event ?? null };
      }),
  );
  return { items, hub: read.hub, names: Object.keys(read) };
}

async function check(load, items, hub) {
  const cases = [];
  for (const { source, event, original } of items) {
    const page = await pageFor(load, event, source === 'borp' ? hub : []);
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
    return { ...item, copy, result, page: pages.get(id) };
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
  const step = process.argv[2];
  const folder = option('folder') ?? '/tmp/event-drafts';
  const samples = option('samples');
  const pages = samples ?? join(folder, 'pages');
  const startedAt = join(folder, 'started');
  if (step === 'read') {
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(join(folder, 'pages'), { recursive: true });
    writeFileSync(startedAt, option('now') ?? new Date().toISOString());
  } else if (step !== 'check') {
    throw new Error('Say read, or check --keys=<the line ask.sql answered with>.');
  }
  // Both steps at one moment, so an event that starts between them is not read two ways.
  const now = new Date(readFileSync(startedAt, 'utf8'));
  const load = pageLoader(pages, { offline: Boolean(samples) });
  const { items, hub, names } = await readAll(load, now);

  if (step === 'read') {
    const keys = items.map(({ source, event }) => readKey(source, event));
    writeFileSync(join(folder, 'ask.sql'), askSql(names, keys));
    log(`Read: ${countBy(items, ({ source }) => source)}`);
    log(`Next: run ${join(folder, 'ask.sql')}`);
    return;
  }
  const wanted = askedKeys(option('keys'));
  const chosen = items.filter(({ source, event }) => wanted.has(readKey(source, event).key));
  if (chosen.length === 0) {
    log('Nothing new or changed: nothing to save.');
    return;
  }
  const checked = await check(load, chosen, hub);
  const files = saveFiles(checked);
  files.forEach((sql, i) => {
    writeFileSync(join(folder, `save-${String(i + 1).padStart(2, '0')}.sql`), sql);
  });
  log(`Checked: ${countBy(checked, ({ result }) => result?.verdict ?? 'not checked')}`);
  log(`Next: run ${files.length} files, ${join(folder, 'save-01.sql')} onward`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
