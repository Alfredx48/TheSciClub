import { StrictMode } from 'react';
import { prerender } from 'react-dom/static.edge';
import { hrefOf, type Page } from './address';
import { App, titleOf } from './app';
import { CAMPS } from './camps';
import { today } from './dates';
import { FUNDERS, NEEDS } from './grants';
import { HANDCYCLES, STYLES } from './handcycles';
import { detailsOf } from './organization-pages';
import { COUNTED_SPORTS, MAKERS, ORGANIZATIONS } from './organizations';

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
const FRONT =
  'Find adaptive sports near you: places to ride, ski, paddle and climb, multi-day camps, and grants that help pay for equipment.';

interface Written {
  page: Page;
  about: string;
}

export const PAGES: readonly Written[] = [
  { page: '', about: FRONT },
  { page: 'camps=', about: 'Multi-day adaptive sports camps, by month and by sport.' },
  { page: 'grants=', about: 'Grants for people with disabilities, by the date to apply.' },
  ...COUNTED_SPORTS.flatMap(({ id, name }): Written[] => [
    { page: `sport=${id}`, about: `${name}: adaptive programs near you, camps and grants.` },
    { page: `map=${id}`, about: `${name}: adaptive programs on a map.` },
    { page: `camps=${id}`, about: `Multi-day adaptive camps: ${name}.` },
  ]),
  ...NEEDS.map(
    ({ id }): Written => ({ page: `grants=${id}`, about: 'Grants, by the date to apply.' }),
  ),
  ...FUNDERS.map(({ id, about }): Written => ({ page: `grant=${id}`, about })),
  ...CAMPS.map(({ id, about }): Written => ({ page: `camp=${id}`, about })),
  {
    page: 'handcycles=',
    about: 'Every type of handcycle: pros, cons, prices and where to try one.',
  },
  ...STYLES.map(({ id, about }): Written => ({ page: `handcycles=${id}`, about })),
  ...HANDCYCLES.map(
    ({ slug, name, about }): Written => ({
      page: `handcycle=${slug}`,
      about: about || `${name}: price, tags and where to find one.`,
    }),
  ),
  { page: 'map=makers', about: 'Companies that make adaptive sports equipment, on a map.' },
  { page: 'makers=', about: 'Companies that make adaptive sports equipment, on a map.' },
  ...MAKERS.map(
    ({ slug, name, makes = [] }): Written => ({
      page: `maker=${slug}`,
      about: `${name}: ${makes.join(', ') || 'adaptive equipment'}.`,
    }),
  ),
  ...ORGANIZATIONS.map(
    (organization): Written => ({
      page: `org=${organization.slug}`,
      about: detailsOf(organization).about?.[0] ?? `${organization.name}: adaptive sports.`,
    }),
  ),
];

/** The page's file: /org/borp is org/borp.html, which is served without its ending. */
export const fileOf = (page: Page) => (page ? `${hrefOf(page).slice(1)}.html` : 'index.html');

const escaped = (words: string) =>
  words.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Its HTML, in the built index.html, whose scripts then take over. */
export async function write(shell: string, page: Page, about: string, live: boolean) {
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
      live ? `<link rel="canonical" href="${SITE}${hrefOf(page)}" />` : meta,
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
    ...PAGES.map(({ page }) => `<url><loc>${SITE}${hrefOf(page)}</loc></url>`),
    '</urlset>',
    '',
  ].join('\n');

export const ROBOTS_TXT = `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`;
