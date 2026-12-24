/**
 * What of the wiki is not translated yet, after `pnpm build:wiki`: `node scripts/wiki-words.mjs pl`
 * lists the English texts, without names, addresses and numbers, which stay as they are
 * (wiki/languages/README.md).
 */
import { globSync, readFileSync } from 'node:fs';

const [language = 'pl', kinds = ''] = process.argv.slice(2);
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const { missed } = read(`node_modules/.cache/wiki-languages/${language}.json`);

/** Fields whose words are somebody's name, or an address. */
const NAMES = new Set(
  'name city street region address from by person title email phone page url link website maker madeBy poster src picture from at'.split(
    ' ',
  ),
);
const names = new Set();
/** Names that are words all the same, by the file and the field they are in. */
const WORDS = /guides\/|grants|cycling-more|guide-index/;
const walk = (value, field, words) => {
  if (typeof value === 'string') {
    if (NAMES.has(field) && !words) names.add(value.replace(/\s+/g, ' ').trim());
  } else if (Array.isArray(value)) for (const one of value) walk(one, field, words);
  else if (value)
    for (const [key, one] of Object.entries(value))
      walk(
        one,
        key,
        words || key === 'facts' || key === 'links' || key === 'programs' || key === 'types',
      );
};
for (const file of globSync('wiki/data/**/*.json')) walk(read(file), '', WORDS.test(file));
for (const item of read('wiki/data/items.json')) names.add(item.name);
const sorted = missed.filter(([text, page]) => {
  if (kinds && !kinds.split(',').includes(page.split('=')[0])) return false;
  if (names.has(text) || /^(https?:|www\.)|^\S+@\S+$|^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(text))
    return false;
  // Made of names, such as "Photo of <name>": its pattern belongs in ui.json.
  return !text.split(', ').every((part) => names.has(part) || /^[\W\d]*$/.test(part));
});
for (const [text, page] of sorted) console.log(`${page}\t${text}`);
