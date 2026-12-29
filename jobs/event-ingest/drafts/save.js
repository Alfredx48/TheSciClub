/**
 * What the import and its database say to each other. The import has no key to the database: a
 * Claude session runs these files for it through its Supabase connector and copies them by hand,
 * so they are short, plain ASCII, and carry a checksum the database holds them to
 * (private.save_event_drafts, 20261229200000).
 */

import { createHash } from 'node:crypto';

/** At most about this many letters of SQL in one file: one that a session copies whole. */
const FILE_SIZE = 14_000;

const short = (kind, value, length) =>
  createHash(kind).update(value).digest('hex').slice(0, length);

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

/** An event's name and what was read of it, in the letters the database compares. */
export function readKey(source, event) {
  return {
    key: short('sha256', `${source} ${event.external_id}`, 8),
    hash: short('sha256', JSON.stringify([saidBy(event), event.description ?? '', event.raw]), 6),
  };
}

const sources = (names) => `array[${names.map((name) => `'${name}'`).join(', ')}]`;

/** The question: which of these are new, changed or not checked yet. */
export function askSql(names, keys) {
  const seen = keys.map(({ key, hash }) => key + hash).join('');
  return `select private.event_drafts_to_check(${sources(names)}, '${seen}') as keys;\n`;
}

/** The answer's names. Throws at anything else, since it came through somebody's hands. */
export function askedKeys(answer) {
  const clean = (answer ?? '').trim();
  if (clean === 'none') return new Set();
  if (!/^([0-9a-f]{8})+$/.test(clean)) throw new Error('Those are not the keys that were given.');
  return new Set(clean.match(/.{8}/g));
}

const ascii = (json) =>
  json.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** What differs between the dates of one program; the rest is written once a file. */
const PER_DATE = new Set(['start_time', 'end_time', 'url', 'registration_url']);

function saveSql(rows, texts) {
  const used = new Set(rows.flatMap((row) => [row.text, row.corrections.description?.text]));
  const shared = new Map();
  const dates = rows.map(({ said, source, text, corrections, check, ...row }) => {
    const fields = Object.entries(said);
    const program = JSON.stringify({
      source,
      text,
      corrections,
      check,
      said: Object.fromEntries(fields.filter(([field]) => !PER_DATE.has(field))),
    });
    if (!shared.has(program)) shared.set(program, String(shared.size));
    const own = Object.fromEntries(fields.filter(([field]) => PER_DATE.has(field)));
    return { ...row, of: shared.get(program), said: own };
  });
  const payload = ascii(
    JSON.stringify({
      texts: Object.fromEntries([...texts].filter(([key]) => used.has(key))),
      programs: Object.fromEntries([...shared].map(([program, n]) => [n, JSON.parse(program)])),
      rows: dates,
    }),
  );
  if (payload.includes('$ev$')) throw new Error('An event holds the mark that ends a payload.');
  return `select private.save_event_drafts($ev$${payload}$ev$, '${short('md5', payload, 32)}') as saved;\n`;
}

/** The files that save `items`: { source, event, result, page, copy }, a description once a file. */
export function saveFiles(items) {
  const texts = new Map();
  const keyOf = (text) => {
    if (!text) return undefined;
    const key = short('sha256', text, 6);
    texts.set(key, text);
    return key;
  };
  const rows = items.map(({ source, event, result, page, copy }) => {
    const corrections = { ...(result?.corrections ?? {}) };
    if (result?.description) {
      corrections.description = { text: keyOf(result.description), why: page };
    }
    return {
      source,
      id: event.external_id,
      ...readKey(source, event),
      said: saidBy(event),
      text: keyOf(event.description),
      corrections,
      check: result
        ? {
            verdict: result.verdict,
            sources: page ? 2 : 1,
            note: result.note || undefined,
            refused: result.refused.length > 0 ? result.refused : undefined,
          }
        : null,
      copy,
    };
  });
  // The organizers' first: a copy is tied to one that is already there.
  rows.sort(
    (a, b) =>
      Number(a.source === 'hub') - Number(b.source === 'hub') ||
      a.source.localeCompare(b.source) ||
      (a.corrections.description?.text ?? a.text ?? '').localeCompare(
        b.corrections.description?.text ?? b.text ?? '',
      ),
  );
  const files = [];
  let batch = [];
  for (const row of rows) {
    if (batch.length > 0 && saveSql([...batch, row], texts).length > FILE_SIZE) {
      files.push(saveSql(batch, texts));
      batch = [];
    }
    batch.push(row);
  }
  if (batch.length > 0) files.push(saveSql(batch, texts));
  return files;
}
