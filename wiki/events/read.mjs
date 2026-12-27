/**
 * Writes wiki/data/events.json: what is next on the calendars that organizations have on their own
 * websites. `node wiki/events/read.mjs` asks each calendar of feeds.json once, a few at a time.
 * A calendar that does not answer keeps the events it had, for two weeks.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { addDays, readIcs, readPage, readSquarespace, readTribe } from './calendar.mjs';
import { lineUp } from './choose.mjs';

const at = (name) => new URL(name, import.meta.url);
const OUT = at('../data/events.json');
const AGENT = 'Mozilla/5.0 (compatible; calendar-reader/1.0)';
const DAYS_AHEAD = 180;
const KEPT_FOR = 14;
const AT_ONCE = 24;

const READERS = {
  ics: readIcs,
  google: readIcs,
  tribe: readTribe,
  squarespace: readSquarespace,
  page: readPage,
};

const addressOf = ({ kind, url }, { from }) =>
  kind === 'google'
    ? `https://calendar.google.com/calendar/ical/${encodeURIComponent(url)}/public/basic.ics`
    : kind === 'tribe'
      ? `${url}?per_page=50&start_date=${from}`
      : kind === 'squarespace'
        ? `${url}?format=json`
        : url;

async function eventsOf(feed, range) {
  const address = addressOf(feed, range);
  const answer = await fetch(address, {
    headers: { 'User-Agent': AGENT },
    signal: AbortSignal.timeout(20_000),
  });
  if (!answer.ok) throw new Error(String(answer.status));
  return READERS[feed.kind](await answer.text(), range, address);
}

/** Asks every feed. An organization's website is asked for one thing at a time. */
export async function readAll(feeds, range) {
  const found = new Map();
  const failed = new Map();
  const left = Object.entries(feeds);
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let next = left.shift(); next; next = left.shift()) {
        const [id, { feeds: theirs, only }] = next;
        const events = [];
        for (const feed of theirs)
          try {
            events.push(...(await eventsOf(feed, range)));
          } catch (error) {
            failed.set(id, `${feed.url}: ${error.message}`);
          }
        found.set(id, lineUp(events, { only, from: range.from }));
      }
    }),
  );
  return { found, failed };
}

if (import.meta.main) {
  const feeds = JSON.parse(readFileSync(at('feeds.json'), 'utf8'));
  const before = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
  // A day early, so that nothing is gone where it is still today.
  const day = new Date().toISOString().slice(0, 10);
  const from = addDays(day, -1);
  const { found, failed } = await readAll(feeds, { from, to: addDays(day, DAYS_AHEAD) });

  const now = {};
  for (const [id, { link }] of Object.entries(feeds)) {
    const old = before[id];
    const kept = failed.has(id) && old && old.read >= addDays(day, -KEPT_FOR);
    if (kept) now[id] = old;
    else if (found.get(id)?.length) now[id] = { link, read: day, events: found.get(id) };
  }
  // Nearly none means that it is this machine that cannot reach them.
  if (failed.size > Object.keys(feeds).length / 2)
    throw new Error(`${failed.size} of ${Object.keys(feeds).length} calendars did not answer`);
  writeFileSync(OUT, `${JSON.stringify(now, null, 2)}\n`);
  for (const [id, why] of failed) console.log(`${id} did not answer: ${why}`);
  console.log(
    `${Object.keys(now).length} of ${Object.keys(feeds).length} organizations have events ahead`,
  );
}
