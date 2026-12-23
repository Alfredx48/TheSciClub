import { StrictMode } from 'react';
import { prerender } from 'react-dom/static.edge';
import { hrefOf, type Page } from './address';
import { App, titleOf } from './app';
import { CAMPS } from './camps';
import { today } from './dates';
import { FUNDERS, NEEDS } from './grants';
import { ITEM_NAMES, typesOf } from './guides';
import { HANDCYCLES, STYLES } from './handcycles';
import { detailsOf } from './organization-pages';
import {
  COUNTED_SPORTS,
  EVERY_MAKER,
  EVERY_ORGANIZATION,
  MAKERS,
  ORGANIZATIONS,
} from './organizations';
import { HANDCYCLING_ONLY, SPORTS } from './sports';

/**
 * Every page of the wiki as HTML with its words in it, for search engines and for whoever
 * waits on a slow connection. scripts/prerender-wiki.mjs writes them at build time.
 */
const SITE = 'https://wiki.ablebodied.org';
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
      about: `${maker.name}: ${maker.makes?.join(', ') ?? 'adaptive equipment'}.`,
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
export const fileOf = (page: Page) => (page ? `${hrefOf(page).slice(1)}.html` : 'index.html');

const escaped = (words: string) =>
  words.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Its HTML, in the built index.html, whose scripts then take over. */
export async function write(shell: string, { page, about, hidden }: Written, live: boolean) {
  const { prelude } = await prerender(
    <StrictMode>
      <App page={page} written={DAY} />
    </StrictMode>,
    // All in its place: a part put in later needs an inline script, which the site forbids.
    { progressiveChunkSize: Number.POSITIVE_INFINITY },
  );
  const markup = await new Response(prelude).text();
  const title = escaped(titleOf(page, DAY));
  const words = escaped(about.length > 160 ? `${about.slice(0, 157).trimEnd()}…` : about);
  const written = shell
    .replace(TITLE, () => `<title>${title}</title>`)
    .replace(ABOUT, () => `<meta name="description" content="${words}" />`)
    .replace(ROBOTS, (meta) =>
      live && !hidden ? `<link rel="canonical" href="${SITE}${hrefOf(page)}" />` : meta,
    )
    .replace(ROOT, () => `<div id="root" data-page="${page}" data-day="${DAY}">${markup}</div>`);
  if (!written.includes('data-page=') || !written.includes(words))
    throw new Error('wiki/index.html no longer has the title, description and root this expects');
  return written;
}

export const sitemap = () =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...PAGES.filter(({ hidden }) => !hidden).map(
      ({ page }) => `<url><loc>${SITE}${hrefOf(page)}</loc></url>`,
    ),
    '</urlset>',
    '',
  ].join('\n');

export const ROBOTS_TXT = `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`;
