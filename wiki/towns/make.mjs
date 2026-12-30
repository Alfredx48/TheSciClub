/**
 * Writes public/towns/, where the map's search looks up a town, a county or a zip code (towns.ts).
 * From GeoNames (CC BY 4.0, named beside the map): download these into a folder, unpack them, and
 * run `node wiki/towns/make.mjs <the folder>`.
 *
 *   https://download.geonames.org/export/dump/cities5000.zip   cities5000.txt
 *   https://download.geonames.org/export/dump/US.zip           US.txt
 *   https://download.geonames.org/export/zip/US.zip            its US.txt, renamed zips.txt
 */
import { createReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileOf, keyOf } from './key.ts';

const from = process.argv[2];
if (!from) throw new Error('Say which folder the GeoNames files are in.');
const OUT = path.join(import.meta.dirname, '../public/towns');

const rowsOf = async function* (name) {
  const input = createReadStream(path.join(from, name), 'utf8');
  for await (const line of createInterface({ input, crlfDelay: Infinity })) yield line.split('\t');
};

/** GeoNames numbers Canada's provinces. */
const PROVINCES = {
  '01': 'AB',
  '02': 'BC',
  '03': 'MB',
  '04': 'NB',
  '05': 'NL',
  '07': 'NS',
  '08': 'ON',
  '09': 'PE',
  10: 'QC',
  11: 'SK',
  12: 'YT',
  13: 'NT',
  14: 'NU',
};
/** From this size on a city is found by its names in the wiki's languages too: "Munich", "Монреаль". */
const KNOWN_ABROAD = 500_000;
/** Nobody lives in a national park, and more people look for it than for a town of its name. */
const PARK = 50_000;
const SCRIPTS = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{M} '’.-]{4,}$/u;

/** One line for each name, by the file it is in. The largest of the same name and state stays. */
const files = new Map();
function add(key, { name, region, country, latitude, longitude, people }) {
  if (key.length < 2) return;
  const file = fileOf(key);
  const lines = files.get(file) ?? new Map();
  files.set(file, lines);
  const id = `${key}|${region}|${country}`;
  if (region && (lines.get(id)?.people ?? -1) >= people) return;
  const at = [latitude, longitude].map((degrees) => Number(degrees).toFixed(2));
  lines.set(region ? id : `${id}|${at}`, {
    key,
    people,
    line: [key, name, region, country, ...at, people || ''].join('|'),
  });
}

const zips = new Map();
const withPost = new Set();
for await (const [, zip, town, , state, , , , , latitude, longitude] of rowsOf('zips.txt')) {
  if (!state || !latitude) continue;
  withPost.add(`${keyOf(town)}|${state}`);
  const first = zip.charAt(0);
  const at = [latitude, longitude].map((degrees) => Number(degrees).toFixed(2));
  zips.set(first, [...(zips.get(first) ?? []), [zip, town, state, 'US', ...at, ''].join('|')]);
}

for await (const row of rowsOf('US.txt')) {
  const [, name, , , latitude, longitude, , what, , , region, , , , inhabitants] = row;
  const people = Number(inhabitants);
  const town = /^PPL(?:A\d?|C|L)?$/.test(what);
  const wanted =
    (town && (people > 0 || withPost.has(`${keyOf(name)}|${region}`))) ||
    (what === 'PPLX' && people >= 5000) ||
    what === 'ADM2';
  if (what === 'PRK' && / National Park$/.test(name))
    for (const key of [name, name.replace(/ National Park$/, '')])
      add(keyOf(key), { name, region, country: 'US', latitude, longitude, people: PARK });
  if (wanted) add(keyOf(name), { name, region, country: 'US', latitude, longitude, people });
}

for await (const row of rowsOf('cities5000.txt')) {
  const [, name, ascii, others, latitude, longitude, , what, country, , admin, , , , inhabitants] =
    row;
  const people = Number(inhabitants);
  // A part of a city, unless it is as large as one.
  if (what === 'PPLX' && people < 50_000) continue;
  const region = country === 'US' ? admin : country === 'CA' ? (PROVINCES[admin] ?? '') : '';
  const names =
    people >= KNOWN_ABROAD
      ? [name, ascii, ...others.split(',').filter((one) => SCRIPTS.test(one))]
      : [name, ascii];
  for (const key of new Set(names.map(keyOf)))
    add(key, { name, region, country, latitude, longitude, people });
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
for (const [file, lines] of files) {
  const sorted = [...lines.values()].toSorted((a, b) => a.key.localeCompare(b.key, 'en'));
  await writeFile(path.join(OUT, `${file}.txt`), sorted.map(({ line }) => `${line}\n`).join(''));
}
for (const [first, lines] of zips)
  await writeFile(path.join(OUT, `${first}.txt`), `${lines.join('\n')}\n`);
