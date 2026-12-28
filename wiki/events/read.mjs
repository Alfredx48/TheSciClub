/**
 * Writes wiki/data/events.json: what is next on the calendars that organizations have on their own
 * websites. `node wiki/events/read.mjs` asks each calendar of feeds.json once, a few at a time.
 * A calendar that does not answer keeps the events it had, for two weeks.
 *
 * Only events whose title was read by somebody are shown (checked.json). `--new <file>` writes the
 * others there, to read; `--check <file>` then marks them as read. One that should not be shown gets
 * `"leaveOut": true` in the file first, and is not brought up again.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { addDays, readIcs, readPage, readSquarespace, readTribe } from './calendar.mjs';
import { lineUp, titleKey } from './choose.mjs';

const at = (name) => new URL(name, import.meta.url);
const OUT = at('../data/events.json');
const CHECKED = at('checked.json');
const CAMPS = at('../../jobs/event-ingest/camps.json');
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
  if (feed.kind === 'club') {
    // Loaded only here: the club's import, which reads the other kinds with this file, needs none.
    const { readClub } = await import('./club.mjs');
    return readClub(feed, range);
  }
  const address = addressOf(feed, range);
  const answer = await fetch(address, {
    headers: { 'User-Agent': AGENT },
    signal: AbortSignal.timeout(20_000),
  });
  if (!answer.ok) throw new Error(String(answer.status));
  return READERS[feed.kind](await answer.text(), range, address);
}

/** Some sites answer the first visit with a check of the visitor, and the next one with the page. */
async function twice(ask) {
  try {
    return await ask();
  } catch {
    await new Promise((done) => setTimeout(done, 6000));
    return ask();
  }
}

/** Every date on every calendar, by organization, and which calendars did not answer. */
export async function readAll(feeds, range) {
  const found = new Map();
  const failed = new Map();
  const left = Object.entries(feeds);
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let next = left.shift(); next; next = left.shift()) {
        const [id, { feeds: theirs }] = next;
        const events = [];
        for (const feed of theirs)
          try {
            events.push(...(await twice(() => eventsOf(feed, range))));
          } catch (error) {
            failed.set(id, `${feed.url}: ${error.message}`);
          }
        found.set(id, events);
      }
    }),
  );
  // Nearly none means that it is this machine that cannot reach them.
  if (failed.size > Object.keys(feeds).length / 2)
    throw new Error(`${failed.size} of ${Object.keys(feeds).length} calendars did not answer`);
  return { found, failed };
}

const readJson = (file, otherwise) =>
  existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : otherwise;
const writeJson = (file, value) => {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};

const readChecked = () => readJson(CHECKED, { shown: {}, leftOut: {} });

/** The titles somebody has read and found right to show, for each organization. */
export const checkedTitles = () => {
  const { shown } = readChecked();
  return (id) => new Set(shown[id] ?? []);
};

/** Camps are kept by hand (camps.json), and the same one on a calendar is not told twice. */
export const withoutCamps = () => {
  const { camps } = readJson(CAMPS, { camps: [] });
  return (id, events) =>
    events.filter(
      ({ day }) => !camps.some(({ org, from, to }) => org === id && from <= day && day <= to),
    );
};

async function write(newFile) {
  const feeds = readJson(at('feeds.json'));
  const before = readJson(OUT, {});
  // A day early, so that nothing is gone where it is still today.
  const day = new Date().toISOString().slice(0, 10);
  const from = addDays(day, -1);
  const { found, failed } = await readAll(feeds, { from, to: addDays(day, DAYS_AHEAD) });
  const checkedOf = checkedTitles();
  const notCamps = withoutCamps();
  const { leftOut } = readChecked();

  const now = {};
  const fresh = {};
  for (const [id, { link, only }] of Object.entries(feeds)) {
    const old = before[id];
    if (failed.has(id) && old && old.read >= addDays(day, -KEPT_FOR)) {
      now[id] = old;
      continue;
    }
    const unread = new Map();
    const events = lineUp(notCamps(id, found.get(id) ?? []), {
      only,
      from,
      checked: checkedOf(id),
      onNew: (event) => {
        const key = titleKey(event.title);
        if (!leftOut[id]?.includes(key) && !unread.has(key)) unread.set(key, event);
      },
    });
    if (events.length) now[id] = { link, read: day, events };
    if (unread.size) fresh[id] = [...unread.values()];
  }
  writeJson(OUT, now);
  if (newFile) writeJson(newFile, fresh);
  for (const [id, why] of failed) console.log(`${id} did not answer: ${why}`);
  console.log(
    `${Object.keys(now).length} of ${Object.keys(feeds).length} organizations have events ahead`,
  );
  const count = Object.values(fresh).flat().length;
  if (count) console.log(`${count} new titles are not shown yet: read them with --new <file>`);
}

/** Keeps what was decided on the titles in a file that `--new` wrote. */
function markChecked(file) {
  const known = readChecked();
  for (const [id, events] of Object.entries(readJson(file)))
    for (const { title, leaveOut } of events) {
      const list = known[leaveOut ? 'leftOut' : 'shown'];
      list[id] = [...new Set([...(list[id] ?? []), titleKey(title)])].toSorted((a, b) =>
        a.localeCompare(b),
      );
    }
  writeJson(CHECKED, known);
}

if (import.meta.main) {
  const [what, file] = process.argv.slice(2);
  if (what === '--check') markChecked(file);
  else await write(what === '--new' ? file : undefined);
}
