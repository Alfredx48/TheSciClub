/**
 * What the event-drafts function takes and refuses (index.ts is only the network).
 *
 * The caller is a script in a cloud session that also reads other people's web pages, so its key
 * opens this and nothing else, and every field is held to what a draft can have. It cannot read a
 * draft back, approve one, or say a person made a correction. Publishing takes no event from it:
 * the database puts the checked drafts on the calendar, for the sources switched on there.
 */

export interface Deps {
  /** The key the caller has to send. Empty: not set up, and everything is refused. */
  key: string;
  toCheck(sources: string[], seen: string): Promise<string>;
  save(drafts: Draft[]): Promise<number>;
  saveLists(lists: List[]): Promise<number>;
  publish(): Promise<unknown>;
}

interface Finding {
  what: string;
  when: string;
  why: string;
}
/** What the agent found missing from a source's list, or on it and not on the source. */
export interface List {
  source: string;
  read: number;
  missing: Finding[];
  extra: Finding[];
}

export interface Draft {
  source: string;
  id: string;
  key: string;
  hash: string;
  said: Record<string, string | boolean>;
  corrections: Record<string, { value: string | null; why: string | null }>;
  check: { verdict: string; sources: number; note: string | null; refused: string[] } | null;
  copy: { source: string; id: string; match: string } | null;
  calendar: { format: string | null; tags: string[]; series: string; contact: boolean } | null;
}

const SOURCES = new Set(['borp', 'shared-adventures', 'paracliffhangers', 'hub']);
/** In one request; the script sends as many requests as it needs. */
export const MAX_DRAFTS = 100;
const MAX_BYTES = 1_000_000;

class Refused extends Error {}

type Check<T> = (value: unknown, name: string) => T;

const text =
  (max: number, shape?: RegExp): Check<string> =>
  (value, name) => {
    if (typeof value !== 'string' || value === '' || value.length > max || value.includes('\0'))
      throw new Refused(`${name} is not text of at most ${max} letters`);
    if (shape && !shape.test(value)) throw new Refused(`${name} is not written as it should be`);
    return value;
  };
const oneOf =
  (...allowed: string[]): Check<string> =>
  (value, name) => {
    if (typeof value !== 'string' || !allowed.includes(value))
      throw new Refused(`${name} is not one of ${allowed.join(', ')}`);
    return value;
  };
const yes: Check<boolean> = (value, name) => {
  if (value !== true) throw new Refused(`${name} is only ever true`);
  return true;
};
const when: Check<string> = (value, name) => {
  const at = text(30, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/)(value, name);
  if (Number.isNaN(Date.parse(at))) throw new Refused(`${name} is not a time`);
  return at;
};
const link = text(2000, /^https?:\/\/[^\s<>"]+$/i);
const status = oneOf('on', 'closed', 'cancelled');

const SAID: Record<string, Check<string | boolean>> = {
  title: text(300),
  description: text(20_000),
  start_time: when,
  end_time: when,
  all_day: yes,
  timezone: text(60, /^[A-Za-z_+\-/0-9]+$/),
  location: text(500),
  stated_city: text(100),
  url: link,
  registration_url: link,
  program_page: link,
  host_name: text(200),
  status,
  members_only: yes,
};
const CORRECTED: Record<string, Check<string>> = {
  title: text(300),
  description: text(20_000),
  start_time: when,
  end_time: when,
  location: text(500),
  registration_url: link,
  status,
};

function object(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Refused(`${name} is not an object`);
  return value as Record<string, unknown>;
}

/** An object with these names and no other. */
function fields(value: unknown, name: string, allowed: readonly string[]) {
  const given = object(value, name);
  const other = Object.keys(given).find((key) => !allowed.includes(key));
  if (other !== undefined)
    throw new Refused(`${name} has a field it cannot: ${other.slice(0, 40)}`);
  return given;
}

const source: Check<string> = (value, name) => oneOf(...SOURCES)(value, name);
const optional = <T>(check: Check<T>, value: unknown, name: string): T | null =>
  value === undefined || value === null ? null : check(value, name);

function draftOf(value: unknown, at: number): Draft {
  const name = `drafts[${at}]`;
  const given = fields(value, name, [
    'source',
    'id',
    'key',
    'hash',
    'said',
    'corrections',
    'check',
    'copy',
    'calendar',
  ]);

  const said: Draft['said'] = {};
  for (const [field, words] of Object.entries(
    fields(given.said, `${name}.said`, Object.keys(SAID)),
  ))
    said[field] = SAID[field]?.(words, `${name}.said.${field}`) ?? '';
  if (!said.title || !said.start_time) throw new Refused(`${name} has no name or no start`);

  const corrections: Draft['corrections'] = {};
  for (const [field, correction] of Object.entries(
    fields(given.corrections ?? {}, `${name}.corrections`, Object.keys(CORRECTED)),
  )) {
    const label = `${name}.corrections.${field}`;
    const { value: right, why } = fields(correction, label, ['value', 'why']);
    corrections[field] = {
      value: CORRECTED[field]?.(right, `${label}.value`) ?? null,
      why: optional(text(2000), why, `${label}.why`),
    };
  }

  let check: Draft['check'] = null;
  if (given.check !== undefined && given.check !== null) {
    const answer = fields(given.check, `${name}.check`, ['verdict', 'sources', 'note', 'refused']);
    const refused = answer.refused ?? [];
    if (!Array.isArray(refused) || refused.length > 20)
      throw new Refused(`${name}.check.refused is not a short list`);
    check = {
      verdict: oneOf('right', 'corrected', 'unsure')(answer.verdict, `${name}.check.verdict`),
      sources: answer.sources === 2 ? 2 : 1,
      note: optional(text(500), answer.note, `${name}.check.note`),
      refused: refused.map((one) => text(300)(one, `${name}.check.refused`)),
    };
  }

  let copy: Draft['copy'] = null;
  if (given.copy !== undefined && given.copy !== null) {
    const of = fields(given.copy, `${name}.copy`, ['source', 'id', 'match']);
    copy = {
      source: source(of.source, `${name}.copy.source`),
      id: text(1000)(of.id, `${name}.copy.id`),
      match: oneOf('copy', 'maybe', 'different')(of.match, `${name}.copy.match`),
    };
  }

  let calendar: Draft['calendar'] = null;
  if (given.calendar !== undefined && given.calendar !== null) {
    const label = `${name}.calendar`;
    const shown = fields(given.calendar, label, ['format', 'tags', 'series', 'contact']);
    if (!Array.isArray(shown.tags) || shown.tags.length > 10)
      throw new Refused(`${label}.tags is not a short list`);
    calendar = {
      format: optional(oneOf('in_person', 'online', 'hybrid'), shown.format, `${label}.format`),
      tags: shown.tags.map((tag) => text(40, /^[a-z0-9-]+$/)(tag, `${label}.tags`)),
      series: text(300, /^[a-z0-9 ]+$/)(shown.series, `${label}.series`),
      contact: shown.contact === true,
    };
  }

  return {
    source: source(given.source, `${name}.source`),
    id: text(1000)(given.id, `${name}.id`),
    key: text(8, /^[0-9a-f]{8}$/)(given.key, `${name}.key`),
    hash: text(6, /^[0-9a-f]{6}$/)(given.hash, `${name}.hash`),
    said,
    corrections,
    check,
    copy,
    calendar,
  };
}

function findings(value: unknown, name: string): Finding[] {
  if (!Array.isArray(value) || value.length > 20) throw new Refused(`${name} is not a short list`);
  return value.map((one) => {
    const { what, when: dates, why } = fields(one, name, ['what', 'when', 'why']);
    return {
      what: text(200)(what, `${name}.what`),
      when: text(300)(dates, `${name}.when`),
      why: text(500)(why, `${name}.why`),
    };
  });
}

function listOf(value: unknown, at: number): List {
  const name = `lists[${at}]`;
  const given = fields(value, name, ['source', 'read', 'missing', 'extra']);
  if (!Number.isInteger(given.read) || Number(given.read) < 0 || Number(given.read) > 10_000)
    throw new Refused(`${name}.read is not a count`);
  return {
    source: source(given.source, `${name}.source`),
    read: Number(given.read),
    missing: findings(given.missing, `${name}.missing`),
    extra: findings(given.extra, `${name}.extra`),
  };
}

const digest = async (words: string) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(words)));

/** Compared as digests, all of them every time, so the answer's speed says nothing of the key. */
async function sameKey(given: string, key: string): Promise<boolean> {
  if (key.length < 32) return false;
  const [a, b] = await Promise.all([digest(given), digest(key)]);
  return a.reduce((differs, byte, i) => differs | (byte ^ (b[i] ?? 0)), 0) === 0;
}

const reply = (code: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status: code,
    headers: { 'Content-Type': 'application/json' },
  });

export async function handle(request: Request, deps: Deps): Promise<Response> {
  if (request.method !== 'POST') return reply(405, { error: 'POST only' });
  if (!(await sameKey(request.headers.get('x-event-drafts-key') ?? '', deps.key)))
    return reply(401, { error: 'not the import' });

  const words = await request.text();
  if (words.length > MAX_BYTES) return reply(413, { error: 'too much at once' });
  try {
    let parsed: unknown;
    try {
      parsed = JSON.parse(words);
    } catch {
      throw new Refused('The request is not JSON');
    }
    const { action } = object(parsed, 'The request');
    if (action === 'check') {
      const given = fields(parsed, 'The request', ['action', 'sources', 'seen']);
      if (!Array.isArray(given.sources) || given.sources.length === 0)
        throw new Refused('sources is not a list');
      const sources = given.sources.map((one) => source(one, 'sources'));
      const seen = text(140_000, /^([0-9a-f]{14})+$/)(given.seen, 'seen');
      return reply(200, { keys: await deps.toCheck(sources, seen) });
    }
    if (action === 'save') {
      const { drafts } = fields(parsed, 'The request', ['action', 'drafts']);
      if (!Array.isArray(drafts) || drafts.length === 0 || drafts.length > MAX_DRAFTS)
        throw new Refused(`drafts is not a list of 1 to ${MAX_DRAFTS}`);
      return reply(200, { saved: await deps.save(drafts.map(draftOf)) });
    }
    if (action === 'lists') {
      const { lists } = fields(parsed, 'The request', ['action', 'lists']);
      if (!Array.isArray(lists) || lists.length === 0 || lists.length > SOURCES.size)
        throw new Refused(`lists is not a list of 1 to ${SOURCES.size}`);
      return reply(200, { saved: await deps.saveLists(lists.map(listOf)) });
    }
    if (action === 'publish') {
      fields(parsed, 'The request', ['action']);
      return reply(200, { published: await deps.publish() });
    }
    throw new Refused('action is not check, save, publish or lists');
  } catch (error) {
    if (error instanceof Refused) return reply(400, { error: error.message });
    console.error('event-drafts:', error instanceof Error ? error.message : error);
    return reply(502, { error: 'the database did not take it' });
  }
}
