/**
 * How the import reaches its database: through the event-drafts function and nothing else
 * (supabase/functions/event-drafts). It has no database key. The function's own key is added to
 * these requests by the cloud environment the task runs in, so nothing here holds or sees it.
 */

import { createHash } from 'node:crypto';
import { classifyFormat, classifyTags, containsContactDetails } from '../classify.js';
import { normalizeTitle } from '../series.js';

/** Drafts in one request: what the function takes at most (MAX_DRAFTS, handler.ts). */
const AT_ONCE = 100;

const short = (value, length) => createHash('sha256').update(value).digest('hex').slice(0, length);

/** What a draft keeps of an event: nothing that only says "the usual". */
export function saidBy({
  external_id: _,
  raw: __,
  description: ___,
  description_html: ____,
  ...event
}) {
  const said = Object.fromEntries(
    Object.entries(event).filter(([, value]) => value !== null && value !== '' && value !== false),
  );
  if (said.status === 'on') delete said.status;
  if (said.url === said.registration_url) delete said.url;
  return said;
}

/** What the calendar shows beyond the event's own words, by the same rules as today's import. */
export function calendarOf(event) {
  const words = { ...event, location: event.location ?? '', description: event.description ?? '' };
  return {
    format: classifyFormat(words),
    tags: classifyTags(words),
    series: normalizeTitle(event.title),
    contact: containsContactDetails(words.description),
  };
}

/** An event's name and what was read of it, in the letters the database compares. */
export function readKey(source, event) {
  const read = [saidBy(event), event.description ?? '', event.raw, calendarOf(event)];
  return {
    key: short(`${source} ${event.external_id}`, 8),
    hash: short(JSON.stringify(read), 6),
  };
}

/** One request to the function. Throws with what it answered when it refuses. */
async function ask(url, body, send) {
  const response = await send(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const answer = await response.json().catch(() => null);
  if (!response.ok || !answer)
    throw new Error(
      `The event-drafts function answered ${response.status}: ${answer?.error ?? ''}`,
    );
  return answer;
}

/** The keys, of the events just read, that are new, changed or never checked. */
export async function toCheck(url, sources, keys, send = fetch) {
  const seen = keys.map(({ key, hash }) => key + hash).join('');
  const { keys: found } = await ask(url, { action: 'check', sources, seen }, send);
  return new Set(found === 'none' ? [] : found.match(/.{8}/g));
}

/** An event and what the agent said of it, as the function takes it. */
export function draftOf({ source, event, result, page, copy }) {
  const corrections = { ...(result?.corrections ?? {}) };
  if (result?.description) corrections.description = { value: result.description, why: page };
  const right = Object.fromEntries(Object.entries(corrections).map(([f, c]) => [f, c.value]));
  return {
    source,
    id: event.external_id,
    ...readKey(source, event),
    said: { ...saidBy(event), ...(event.description ? { description: event.description } : {}) },
    corrections,
    check: result && {
      verdict: result.verdict,
      sources: page ? 2 : 1,
      note: result.note || null,
      refused: result.refused,
    },
    copy: copy ?? null,
    calendar: calendarOf({ ...event, ...right }),
  };
}

/** Saves `items`, copies last: each is tied to one that is already there. */
export async function saveDrafts(url, items, send = fetch) {
  const drafts = [...items]
    .sort((a, b) => Number(Boolean(a.copy)) - Number(Boolean(b.copy)))
    .map(draftOf);
  let saved = 0;
  for (let i = 0; i < drafts.length; i += AT_ONCE)
    saved += (await ask(url, { action: 'save', drafts: drafts.slice(i, i + AT_ONCE) }, send)).saved;
  return saved;
}

/** Saves what is missing from each source's list, or not on it, in place of the last answer. */
export const saveLists = (url, lists, send = fetch) => ask(url, { action: 'lists', lists }, send);

/**
 * Puts the checked events on the calendar and brings those on it up to date, for the sources
 * switched on in the database (20261230020000). A few at a time, so asked until none is left.
 */
export async function publishDrafts(url, send = fetch) {
  const total = { added: 0, changed: 0, cancelled: 0 };
  for (let round = 0; round < 30; round += 1) {
    const { published } = await ask(url, { action: 'publish' }, send);
    for (const name of Object.keys(total)) total[name] += published[name];
    if (published.left === 0) return total;
  }
  throw new Error('The calendar was still not up to date after 30 rounds.');
}
