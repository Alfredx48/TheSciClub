import { StrictMode } from 'react';
import { prerender } from 'react-dom/static.edge';
import { hrefOf, type Page, SITE } from './address';
import { App, titleOf } from './app';
import { CAMPS, campOf } from './camps';
import { COUNTED_SPORTS } from './counted-sports';
import { today } from './dates';
import { EVERYTHING_TOLD } from './everything-told';
import { FUNDERS, funderOf, NEEDS } from './grants';
import { type Guide, ITEM_NAMES, typeNamed, typesOf } from './guides';
import { HANDCYCLES, handcycleOf, STYLES } from './handcycles';
import { ITEMS } from './items';
import { detailsOf, know, organizationOf, type ToldShare, toldIn, toldOf } from './known';
import { isApart, type Own, PAGE, rewrites, shareOf } from './languages/apart';
import { LANGUAGE_IDS, type LanguageId } from './languages/languages';
import {
  addWords,
  languageNow,
  setLanguage,
  translate,
  type Words,
  watching,
} from './languages/words';
import { EVERY_MAKER, MAKERS } from './organization';
import { EVERY_ORGANIZATION, ORGANIZATIONS } from './organizations';
import { robotsTxt } from './robots';
import { SUGGEST } from './shell';
import { HANDCYCLING_ONLY, SPORTS } from './sports';

/**
 * Every page of the wiki as HTML with its words in it, for search engines and for whoever
 * waits on a slow connection. scripts/prerender-wiki.mjs writes them at build time.
 */
for (const told of EVERYTHING_TOLD) know(told);

const DAY = today();
const TITLE = /<title>[^<]*<\/title>/;
const ABOUT = /<meta\s+name="description"[^>]*>/;
const ROBOTS = /<meta name="robots"[^>]*>/;
const ROOT = '<div id="root"></div>';
const FRONT = HANDCYCLING_ONLY
  ? 'Find handcycling near you: places to ride, handcycles and what they cost, multi-day camps, and grants that help pay for equipment.'
  : 'Find adaptive sports near you: places to go, equipment and what it costs, multi-day camps, and grants that help pay for it.';
const MAKERS_ABOUT = `Companies that make ${HANDCYCLING_ONLY ? 'handcycles' : 'adaptive sports equipment'}, what they sell and for how much.`;

interface Written {
  page: Page;
  about: string;
  /** Has only what the wiki does not show yet: for who has the address, not for search engines. */
  hidden?: boolean;
}

export const PAGES: readonly Written[] = [
  { page: '', about: FRONT },
  ...(HANDCYCLING_ONLY
    ? []
    : [
        {
          page: 'equipment=' as const,
          about:
            'Handcycles, sit-skis, beach wheelchairs and other adaptive sports equipment: what it is good for and what it costs.',
        },
      ]),
  { page: 'camps=', about: 'Multi-day adaptive sports camps, by month and by sport.' },
  { page: 'grants=', about: 'Grants for people with disabilities, by the date to apply.' },
  ...COUNTED_SPORTS.flatMap(({ id, name }): Written[] => [
    {
      page: `sport=${id}`,
      about:
        id === 'cycling'
          ? 'Every type of handcycle: what it is good for, what it costs, and where to try one.'
          : `${name}: adaptive programs near you, camps and grants.`,
    },
    { page: `map=${id}`, about: `${name}: adaptive programs on a map.` },
  ]),
  ...SPORTS.map(
    ({ id, name }): Written => ({
      page: `camps=${id}`,
      about: `Multi-day adaptive camps: ${name}.`,
    }),
  ),
  ...NEEDS.map(
    ({ id }): Written => ({ page: `grants=${id}`, about: 'Grants, by the date to apply.' }),
  ),
  ...FUNDERS.map(({ id, about }): Written => ({ page: `grant=${id}`, about })),
  ...CAMPS.map(({ id, about }): Written => ({ page: `camp=${id}`, about })),
  ...STYLES.map(({ id, about }): Written => ({ page: `handcycles=${id}`, about })),
  ...HANDCYCLES.map(
    ({ slug, name, about }): Written => ({
      page: `handcycle=${slug}`,
      about: about || `${name}: price, tags and where to find one.`,
    }),
  ),
  { page: 'map=makers', about: MAKERS_ABOUT },
  {
    page: 'map=grants',
    about: 'Organizations that give grants to people with disabilities, on a map.',
  },
  { page: 'makers=', about: MAKERS_ABOUT },
  ...COUNTED_SPORTS.flatMap(({ id, name }) =>
    typesOf(id).map(
      (type): Written => ({
        page: `equipment=${type.slug}`,
        about: `${type.name}, for ${name.toLowerCase()}: what it is good for, what it costs, and who makes it.`,
      }),
    ),
  ),
  ...ITEM_NAMES.map(
    ([slug, name]): Written => ({
      page: `item=${slug}`,
      about: `${name}: price, details and who makes it.`,
    }),
  ),
  ...EVERY_MAKER.map(
    (maker): Written => ({
      page: `maker=${maker.slug}`,
      about: `Equipment from ${maker.name}: ${maker.makes?.length ? maker.makes.join(', ') : 'for adaptive sports'}.`,
      hidden: !MAKERS.includes(maker),
    }),
  ),
  ...EVERY_ORGANIZATION.map(
    (organization): Written => ({
      page: `org=${organization.slug}`,
      about: detailsOf(organization).about?.[0] ?? `${organization.name}: adaptive sports.`,
      hidden: !ORGANIZATIONS.includes(organization),
    }),
  ),
];

/** The page's file: /org/borp is org/borp.html, which is served without its ending. */
export const fileOf = (page: Page) => `${hrefOf(page).slice(1)}${page ? '.html' : 'index.html'}`;

const FILES = import.meta.glob<Words>('./languages/*/*.json', { eager: true, import: 'default' });
const GUIDES = import.meta.glob<Guide>('./data/guides/*.json', { eager: true, import: 'default' });
/** In every page's scripts (languages/load.ts), so not in its HTML. */
const SHARED = /\/(ui|places|search)\.json$/;

/** Everything a page can say, also what is folded away until it is asked for. */
function dataOf(page: Page): unknown {
  const [kind, value = ''] = page.split('=');
  const guide = (sport: string) => GUIDES[`./data/guides/${sport}.json`];
  if (kind === 'org') {
    const organization = organizationOf(value);
    return (
      organization && [detailsOf(organization), CAMPS.filter(({ org }) => org === organization.id)]
    );
  }
  if (kind === 'sport') return guide(value);
  if (kind === 'equipment') {
    const type = typeNamed(value);
    return type && guide(type.sport)?.types.find(({ id }) => id === type.id);
  }
  if (kind === 'item') return ITEMS.find(({ slug }) => slug === value);
  if (kind === 'handcycle') return handcycleOf(value);
  if (kind === 'camp') return campOf(value);
  return kind === 'grant' ? funderOf(value) : undefined;
}

function textsIn(data: unknown, texts: string[] = []): string[] {
  if (typeof data === 'string') texts.push(data);
  else if (data !== null && typeof data === 'object')
    for (const each of Object.values(data)) textsIn(each, texts);
  return texts;
}

let own: Words = {};
const used = new Set<string>();
/** Texts with no translation, and a page that has each. */
const missed = new Map<string, Page>();

/** From here on pages are written in this language. */
export function begin(language: LanguageId) {
  const file = (name: string) => FILES[`./languages/${language}/${name}.json`];
  own = Object.fromEntries(
    Object.entries(FILES)
      .filter(([path]) => path.includes(`/${language}/`) && !SHARED.test(path))
      .flatMap(([, words]) => Object.entries(words)),
  );
  setLanguage(language, file('ui'), file('places'));
  addWords(own);
  used.clear();
  missed.clear();
}

/** What the pages written since `begin` lack, and translations no page uses any more. */
export const report = () => ({
  missed: [...missed],
  unused: Object.keys(own).filter((key) => !used.has(key)),
});
export { isApart, LANGUAGE_IDS, rewrites, shareOf };

const escaped = (words: string) =>
  words.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** A page as it is drawn, with the words it needs in this language. */
async function draw({ page, about }: Written) {
  const seen = { used: new Set<string>(), missed: new Set<string>() };
  watching(seen);
  const { prelude } = await prerender(
    <StrictMode>
      <App page={page} written={DAY} />
    </StrictMode>,
    // All in its place: a part put in later needs an inline script, which the site forbids.
    { progressiveChunkSize: Number.POSITIVE_INFINITY },
  );
  const markup = await new Response(prelude).text();
  const said = translate(about);
  const short = said.length > 160 ? `${said.slice(0, 157).trimEnd()}…` : said;
  for (const text of textsIn(dataOf(page))) if (Object.hasOwn(own, text)) seen.used.add(text);
  watching(null);
  for (const text of seen.used) used.add(text);
  for (const text of seen.missed) if (!missed.has(text)) missed.set(text, page);
  const words: Words = Object.fromEntries(
    [...seen.used].flatMap((key) => (own[key] === undefined ? [] : [[key, own[key]]])),
  );
  return { markup, about: short, words };
}

/** What a page without a file of its own needs (languages/apart.ts). */
export async function ownOf(written: Written): Promise<Own> {
  const { about, words } = await draw(written);
  return { words, about, ...(written.hidden && { hidden: true }) };
}

/** What the organizations' pages need, in files that each have some of them (bring.ts). */
export function toldShares(): [file: string, json: string][] {
  const shares: Record<string, Record<string, ToldShare[string]>> = {};
  for (const told of EVERYTHING_TOLD) {
    const file = toldIn(told.row.slug);
    shares[file] ??= {};
    shares[file][told.row.slug] = told;
  }
  return Object.entries(shares).map(([file, share]) => [file, JSON.stringify(share)]);
}

/** Data in a page's HTML. Not a script that runs, so the site's rules allow it. */
const dataIn = (id: string, data: unknown) =>
  `<script type="application/json" id="${id}">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;

const PAGE_IN = '<html lang="en">';
/** The file those pages share: nothing in it but that the page is coming. */
export function writeShared(shell: string, live: boolean): [file: string, html: string] {
  const language = languageNow();
  const html = shell
    .replace(PAGE_IN, () => `<html lang="${language}">`)
    .replace(TITLE, () => '<title>Able Bodied Wiki</title>')
    .replace(ROBOTS, (meta) => (live ? '' : meta))
    .replace(
      ROOT,
      () =>
        `<div id="root" data-apart><p class="p-6 text-ink2">${escaped(translate('Loading…'))}</p></div>`,
    );
  if (!html.includes('data-apart')) throw new Error('wiki/index.html no longer has its root');
  return [`${language}/${PAGE}.html`, html];
}

/** Its HTML, in the built index.html, whose scripts then take over. */
export async function write(shell: string, written: Written, live: boolean) {
  const { page, hidden } = written;
  const drawn = await draw(written);
  const title = escaped(titleOf(page, DAY));
  const words = escaped(drawn.about);
  const language = languageNow();
  // Read by languages/load.ts and by bring.ts.
  const ownWords = language === 'en' ? '' : dataIn('words', drawn.words);
  const organization = page.startsWith('org=') && organizationOf(page.slice('org='.length));
  const told = organization ? dataIn('organization', toldOf(organization)) : '';
  const others = LANGUAGE_IDS.map(
    (id) => `<link rel="alternate" hreflang="${id}" href="${SITE}${hrefOf(page, '', id)}" />`,
  );
  const html = shell
    .replace(TITLE, () => `<title>${title}</title>`)
    .replace(ABOUT, () => `<meta name="description" content="${words}" />`)
    .replace(ROBOTS, (meta) =>
      live && !hidden
        ? [`<link rel="canonical" href="${SITE}${hrefOf(page)}" />`, ...others].join('')
        : meta,
    )
    .replace(PAGE_IN, () => `<html lang="${language}">`)
    .replace(
      ROOT,
      () =>
        `<div id="root" data-page="${page}" data-day="${DAY}">${drawn.markup}</div>${ownWords}${told}`,
    );
  if (!html.includes('data-page=') || !html.includes(words))
    throw new Error('wiki/index.html no longer has the title, description and root this expects');
  return html;
}

const NAMESPACE = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
const xml = (kind: 'urlset' | 'sitemapindex', entries: string[]) =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<${kind} ${NAMESPACE}>`,
    ...entries,
    `</${kind}>`,
    '',
  ].join('\n');

/** One for each language, as a sitemap holds 50,000 addresses at most, and the one that lists them. */
export const sitemaps = (): [name: string, xml: string][] => [
  ...LANGUAGE_IDS.map((language): [string, string] => [
    `sitemap-${language}.xml`,
    xml(
      'urlset',
      [
        ...PAGES.filter(({ hidden }) => !hidden).map(
          ({ page }) => `${SITE}${hrefOf(page, '', language)}`,
        ),
        // The form for updates, in English only: cloudflare/wiki/worker.ts answers it.
        ...(language === 'en' ? [SUGGEST] : []),
      ].map((address) => `<url><loc>${address}</loc></url>`),
    ),
  ]),
  [
    'sitemap.xml',
    xml(
      'sitemapindex',
      LANGUAGE_IDS.map(
        (language) => `<sitemap><loc>${SITE}/sitemap-${language}.xml</loc></sitemap>`,
      ),
    ),
  ],
];

export const ROBOTS_TXT = robotsTxt(SITE);
